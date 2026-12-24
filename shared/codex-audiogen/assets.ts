import { Buffer } from "node:buffer";
import type { CodexToolAudioItem } from "./codex-audio/tool-details.ts";
import {
	downloadSignedFile,
	type McpContentItem,
	type McpToolResult,
} from "./rpc.ts";
import type { AudiogenHost, AudiogenRunResult } from "./types.ts";
import { parseWavHeader, stitchWavPair } from "./wav.ts";

const MAX_ATTACH_AUDIO_BYTES = 15 * 1024 * 1024;
const EXTENSION_MARKER = "append it to the previous recording";

export function extractText(result: McpToolResult): string {
	return result.content
		.filter(
			(item): item is McpContentItem & { text: string } =>
				item.type === "text" && typeof item.text === "string",
		)
		.map((item) => item.text.trim())
		.filter(Boolean)
		.join("\n");
}

function extractTaskId(text: string): string | undefined {
	return text.match(/\b((?:ag|audiogen)_[a-f0-9]{32})\b/i)?.[1];
}

export function sanitizeName(name: string, fallback: string): string {
	const leaf = name.split(/[\\/]/).at(-1)?.trim() || fallback;
	return leaf.replace(/[^A-Za-z0-9._-]+/g, "_") || fallback;
}

export function stemPath(path: string): string {
	return path.replace(/\.[^./\\]+$/, "");
}

export function ensureWavPath(path: string): string {
	return path.toLowerCase().endsWith(".wav") ? path : `${path}.wav`;
}

export function joinPosix(dir: string, file: string): string {
	return `${dir.replace(/\/+$/, "")}/${file.replace(/^\/+/, "")}`;
}

function downloadUrlOf(item: McpContentItem): string | undefined {
	const meta = item._meta;
	if (!meta) return undefined;
	const url = meta["openai/downloadUrl"];
	return typeof url === "string" && url.trim() ? url.trim() : undefined;
}

export function toAudioItem(
	bytes: Uint8Array,
	label: string,
	durationSeconds: number | undefined,
): CodexToolAudioItem | undefined {
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACH_AUDIO_BYTES) {
		return undefined;
	}
	const base64 = Buffer.from(
		bytes.buffer,
		bytes.byteOffset,
		bytes.byteLength,
	).toString("base64");
	return {
		type: "input_audio",
		audio_url: `data:audio/wav;base64,${base64}`,
		label,
		...(durationSeconds !== undefined ? { durationSeconds } : {}),
	};
}

export function formatWavSummary(bytes: Uint8Array): {
	summary: string;
	durationSeconds?: number | undefined;
} {
	const info = parseWavHeader(bytes);
	if (!info) return { summary: `${bytes.byteLength} bytes` };
	return {
		summary: `${info.durationSeconds.toFixed(2)}s, ${info.sampleRate}Hz ${info.channels}ch ${info.bitsPerSample}-bit`,
		durationSeconds: info.durationSeconds,
	};
}

export async function saveClipAssets(
	result: McpToolResult,
	host: AudiogenHost,
	options: {
		outputPath?: string | undefined;
		baseWavPath?: string | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<AudiogenRunResult> {
	const rawText = extractText(result);
	if (result.isError) {
		throw new Error(rawText || "Codex Sound returned an error.");
	}
	const taskId = extractTaskId(rawText);
	const links = result.content.filter(
		(item) => item.type === "resource_link" && downloadUrlOf(item),
	);
	if (links.length === 0) {
		return {
			text: rawText || "No audio files returned.",
			paths: [],
			...(taskId ? { taskId } : {}),
			audioItems: [],
		};
	}

	const wavLink = links.find(
		(item) =>
			item.mimeType?.toLowerCase().includes("wav") ||
			item.name?.toLowerCase().endsWith(".wav"),
	);
	const datLink = links.find((item) =>
		item.name?.toLowerCase().endsWith(".dat"),
	);
	const isExtension = rawText.toLowerCase().includes(EXTENSION_MARKER);

	const savedPaths: string[] = [];
	const lines: string[] = [];
	const audioItems: CodexToolAudioItem[] = [];

	let wavBytes: Uint8Array | undefined;
	let wavSavedPath: string | undefined;
	let stitchedSavedPath: string | undefined;
	let stitchedBytes: Uint8Array | undefined;

	if (wavLink) {
		const url = downloadUrlOf(wavLink)!;
		wavBytes = await downloadSignedFile(url, {
			fetch: host.fetch,
			signal: options.signal,
		});
		const defaultName = sanitizeName(
			wavLink.name ?? `${taskId ?? "clip"}.wav`,
			"clip.wav",
		);
		const targetWav =
			options.outputPath && !isExtension
				? ensureWavPath(options.outputPath)
				: joinPosix(
						host.defaultOutputDir,
						isExtension ? `ext_${defaultName}` : defaultName,
					);
		wavSavedPath = await host.writeFile(targetWav, wavBytes, options.signal);
		savedPaths.push(wavSavedPath);

		if (isExtension && options.baseWavPath) {
			if (await host.exists(options.baseWavPath, options.signal)) {
				const baseBytes = await host.readFile(
					options.baseWavPath,
					options.signal,
				);
				const stitched = stitchWavPair(baseBytes, wavBytes);
				stitchedBytes = stitched.bytes;
				const fullTarget = options.outputPath
					? ensureWavPath(options.outputPath)
					: joinPosix(
							host.defaultOutputDir,
							`${stemPath(defaultName)}_full.wav`,
						);
				stitchedSavedPath = await host.writeFile(
					fullTarget,
					stitched.bytes,
					options.signal,
				);
				savedPaths.unshift(stitchedSavedPath);
			}
		}
	}

	let datSavedPath: string | undefined;
	if (datLink) {
		const url = downloadUrlOf(datLink)!;
		const datBytes = await downloadSignedFile(url, {
			fetch: host.fetch,
			signal: options.signal,
		});
		const defaultDat = sanitizeName(
			datLink.name ?? `${taskId ?? "clip"}.dat`,
			"clip.dat",
		);
		const targetDat = options.outputPath
			? `${stemPath(ensureWavPath(options.outputPath))}.dat`
			: joinPosix(host.defaultOutputDir, defaultDat);
		datSavedPath = await host.writeFile(targetDat, datBytes, options.signal);
		savedPaths.push(datSavedPath);
	}

	if (stitchedSavedPath && stitchedBytes) {
		const info = formatWavSummary(stitchedBytes);
		lines.push(`Stitched WAV: ${stitchedSavedPath} (${info.summary})`);
	}
	if (wavSavedPath && wavBytes) {
		const info = formatWavSummary(wavBytes);
		const label = isExtension ? "Extension WAV" : "WAV";
		lines.push(`${label}: ${wavSavedPath} (${info.summary})`);
		if (host.attachAudio) {
			const attachBytes = stitchedBytes ?? wavBytes;
			const attachInfo = stitchedBytes ? formatWavSummary(stitchedBytes) : info;
			const item = toAudioItem(
				attachBytes,
				stitchedSavedPath ?? wavSavedPath,
				attachInfo.durationSeconds,
			);
			if (item) audioItems.push(item);
		}
	}
	if (datSavedPath) {
		lines.push(`Continuation latents (.dat): ${datSavedPath}`);
	}
	if (taskId) {
		lines.push(`Task ID: ${taskId}`);
	}
	if (isExtension && !stitchedSavedPath) {
		lines.push(
			"Note: Extension WAV contains only the new segment; append it to the previous clip.",
		);
	}
	return {
		text: lines.join("\n"),
		paths: savedPaths,
		...(taskId ? { taskId } : {}),
		audioItems,
	};
}
