import { open, stat } from "node:fs/promises";
import { extname } from "node:path";
import { inlineAudioEstimates, MAX_AUDIO_SECONDS } from "./audio/estimates.js";
import { probeAudio, probeAudioDurationSeconds } from "./audio/duration.js";
import {
	isValidInlinePcmFormat,
	type InlinePcmAudioFormat,
} from "./audio/tool-details.js";

export {
	isValidInlinePcmFormat,
	isResponsesInputAudioItem,
	orderedToolBlocks,
	toResponsesInputAudioItem,
	toolAudioFromDetails,
	withToolAudioDetails,
	type CodexToolAudioItem,
	type ResponsesInputAudioItem,
	type InlinePcmAudioFormat,
} from "./audio/tool-details.js";
export {
	probeAudioDurationSeconds,
	probeWavDurationSeconds,
} from "./audio/duration.js";
export {
	estimateAudioContextTokens,
	estimateHydratedAudioBytes,
	MAX_AUDIO_SECONDS,
	AUDIO_TOKENS_PER_SECOND,
	MAX_AUDIO_CONTEXT_TOKENS,
	RESPONSES_AUDIO_SAMPLE_RATE,
} from "./audio/estimates.js";
export {
	hasToolAudioHost,
	registerToolAudioHost,
	supportsAudioInput,
} from "./audio/hosts.js";

export const MAX_PROMPT_AUDIO_INPUT_BYTES = 50 * 1024 * 1024;
export const MAX_PROMPT_AUDIO_BASE64_BYTES =
	Math.ceil(MAX_PROMPT_AUDIO_INPUT_BYTES / 3) * 4;

export const MIN_TOOL_AUDIO_WAV_SECONDS = 0.025;
export const MAX_HYDRATED_AUDIO_BYTES = 64 * 1024 * 1024;

export const UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER =
	"audio content omitted because you do not support audio input";
export const AUDIO_PROCESSING_ERROR_PLACEHOLDER =
	"audio content omitted because it could not be processed";
export const AUDIO_TOO_LARGE_PLACEHOLDER =
	"audio content omitted because it exceeded the supported size limit; use a smaller audio file";
export const UNSUPPORTED_AUDIO_FORMAT_PLACEHOLDER =
	"audio content omitted because its format is not supported; use wav, mp3, m4a, webm, or ogg";
export const AUDIO_BUDGET_OMITTED_PLACEHOLDER =
	"[Audio omitted to fit the combined audio limit.]";

export type CanonicalAudioMime =
	| "audio/wav"
	| "audio/mpeg"
	| "audio/mp4"
	| "audio/webm"
	| "audio/ogg"
	| "audio/pcm";

export type PreparedInlineAudioResult =
	| {
			ok: true;
			audioUrl: string;
			mimeType: CanonicalAudioMime;
			bytes: Uint8Array;
			contextTokens: number;
			hydratedBytes: number;
			toolTokens: number;
			durationSeconds?: number | undefined;
			format?: InlinePcmAudioFormat | undefined;
	  }
	| {
			ok: false;
			reason: "invalid_data_url" | "unsupported_format" | "too_large";
			placeholder: string;
			error: string;
	  };

export function canonicalAudioMime(
	mime: string,
): CanonicalAudioMime | undefined {
	switch (mime.toLowerCase()) {
		case "audio/wav":
		case "audio/x-wav":
		case "audio/wave":
		case "audio/vnd.wave":
			return "audio/wav";
		case "audio/mpeg":
		case "audio/mp3":
			return "audio/mpeg";
		case "audio/mp4":
		case "audio/m4a":
		case "audio/x-m4a":
			return "audio/mp4";
		case "audio/webm":
			return "audio/webm";
		case "audio/ogg":
			return "audio/ogg";
		case "audio/pcm":
			return "audio/pcm";
		default:
			return undefined;
	}
}

export function audioMimeForPath(
	filePath: string,
): Exclude<CanonicalAudioMime, "audio/pcm"> | undefined {
	switch (extname(filePath).toLowerCase()) {
		case ".wav":
			return "audio/wav";
		case ".mp3":
			return "audio/mpeg";
		case ".m4a":
			return "audio/mp4";
		case ".webm":
			return "audio/webm";
		case ".ogg":
			return "audio/ogg";
		default:
			return undefined;
	}
}

function invalidDataUrl(reason: string): PreparedInlineAudioResult {
	return {
		ok: false,
		reason: "invalid_data_url",
		placeholder: AUDIO_PROCESSING_ERROR_PLACEHOLDER,
		error: "invalid audio data URL: " + reason,
	};
}

function tooLarge(size: number): PreparedInlineAudioResult {
	return {
		ok: false,
		reason: "too_large",
		placeholder: AUDIO_TOO_LARGE_PLACEHOLDER,
		error: `audio input is too large (${size} bytes; max ${MAX_PROMPT_AUDIO_INPUT_BYTES} bytes)`,
	};
}

// Buffer.from accepts whitespace, URL-safe characters and nonzero padding bits;
// Codex uses strictly padded standard base64.
function validBase64(payload: string): boolean {
	if (payload.length % 4 !== 0 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(payload))
		return false;
	if (payload.endsWith("==")) return /[AQgw]==$/.test(payload);
	if (payload.endsWith("=")) return /[AEIMQUYcgkosw048]=$/.test(payload);
	return true;
}

export function prepareInlineAudioDataUrl(
	audioUrl: string,
	format?: InlinePcmAudioFormat,
): PreparedInlineAudioResult {
	if (!/^data:/i.test(audioUrl))
		return invalidDataUrl("audio input must be a data URL");
	const comma = audioUrl.indexOf(",");
	if (comma < 0) return invalidDataUrl("missing payload separator");
	const header = audioUrl.slice(5, comma);
	const rawMime = header.split(";", 1)[0];
	if (!rawMime) return invalidDataUrl("missing media type");
	const mimeType = canonicalAudioMime(rawMime);
	if (
		!mimeType ||
		(mimeType === "audio/pcm" && !isValidInlinePcmFormat(format))
	) {
		return {
			ok: false,
			reason: "unsupported_format",
			placeholder: UNSUPPORTED_AUDIO_FORMAT_PLACEHOLDER,
			error: "unsupported audio format",
		};
	}
	if (!/;base64(?:;|$)/i.test(header))
		return invalidDataUrl("audio payload is not base64 encoded");
	const payload = audioUrl.slice(comma + 1);
	if (payload.length > MAX_PROMPT_AUDIO_BASE64_BYTES)
		return tooLarge(payload.length);
	if (!payload) return invalidDataUrl("audio payload is empty");
	if (!validBase64(payload)) return invalidDataUrl("invalid base64 payload");
	const bytes = Buffer.from(payload, "base64");
	if (bytes.byteLength > MAX_PROMPT_AUDIO_INPUT_BYTES)
		return tooLarge(bytes.byteLength);

	if (mimeType === "audio/pcm" && bytes.length % 2)
		return invalidDataUrl("incomplete PCM16 frame");
	const canonicalUrl =
		header === mimeType + ";base64" && audioUrl.startsWith("data:")
			? audioUrl
			: `data:${mimeType};base64,${payload}`;
	const probe = probeAudio(bytes, mimeType, format);
	const durationSeconds = probe?.durationSeconds;
	return {
		ok: true,
		audioUrl: canonicalUrl,
		mimeType,
		bytes,
		...inlineAudioEstimates(canonicalUrl.length, probe),
		...(durationSeconds !== undefined ? { durationSeconds } : {}),
		...(mimeType === "audio/pcm" && format ? { format } : {}),
	};
}

export async function readLocalAudioDataUrl(
	filePath: string,
	maxBytes = MAX_PROMPT_AUDIO_INPUT_BYTES,
	signal?: AbortSignal | undefined,
): Promise<{
	audioUrl: string;
	mimeType: Exclude<CanonicalAudioMime, "audio/pcm">;
	bytes: number;
	durationSeconds?: number | undefined;
}> {
	signal?.throwIfAborted();
	const mimeType = audioMimeForPath(filePath);
	if (!mimeType) {
		throw new Error(
			`Unsupported audio format for ${filePath}; use wav, mp3, m4a, webm, or ogg`,
		);
	}
	const limit = Math.min(Math.floor(maxBytes), MAX_PROMPT_AUDIO_INPUT_BYTES);
	if (!Number.isSafeInteger(limit) || limit < 0)
		throw new RangeError("Invalid audio byte limit");
	function checkSize(bytes: number) {
		if (bytes <= limit) return;
		const mib = Math.floor((limit * 100) / (1024 * 1024)) / 100;
		const size = mib >= 1 ? `${mib} MiB` : `${limit} bytes`;
		throw new Error(
			`Audio file exceeds ${size}; use a smaller clip: ${filePath}`,
		);
	}
	const info = await stat(filePath);
	if (!info.isFile()) {
		throw new Error(`Audio path is not a file: ${filePath}`);
	}
	checkSize(info.size);
	// Read up to limit + 1 bytes into a single pre-sized buffer so overflow is
	// still detected if the file grows after stat.
	const readCap = limit + 1;
	let buf = Buffer.allocUnsafe(Math.min(info.size + 1, readCap));
	let offset = 0;
	const fh = await open(filePath, "r");
	try {
		while (offset < readCap) {
			signal?.throwIfAborted();
			if (offset === buf.length) {
				const nextSize = Math.min(
					Math.max(buf.length * 2, buf.length + 65536),
					readCap,
				);
				const grown = Buffer.allocUnsafe(nextSize);
				buf.copy(grown, 0, 0, offset);
				buf = grown;
			}
			const { bytesRead } = await fh.read(
				buf,
				offset,
				buf.length - offset,
				offset,
			);
			if (bytesRead === 0) break;
			offset += bytesRead;
		}
	} finally {
		await fh.close();
	}
	const buffer = offset === buf.length ? buf : buf.subarray(0, offset);
	if (!buffer.length) throw new Error(`Audio file is empty: ${filePath}`);
	checkSize(buffer.byteLength);
	const durationSeconds = probeAudioDurationSeconds(buffer, mimeType);
	if (durationSeconds !== undefined && durationSeconds > MAX_AUDIO_SECONDS) {
		throw new Error(
			`Audio duration (${Math.round(durationSeconds)}s) exceeds the ${MAX_AUDIO_SECONDS}s (20 minute) limit: ${filePath}`,
		);
	}
	return {
		audioUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
		mimeType,
		bytes: buffer.byteLength,
		...(durationSeconds !== undefined ? { durationSeconds } : {}),
	};
}
