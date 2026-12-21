import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

export type FfmpegConfig = {
	env: ExecutionEnv;
	context: Context;
	ffmpegPath?: string;
	ffprobePath?: string;
};

export type VideoMetadata = {
	durationSeconds: number;
	width: number;
	height: number;
	sourceFps: number | null;
	hasAudio: boolean;
};

type SampledFrame = {
	timestampSeconds: number;
	bytes: Uint8Array;
	mimeType: "image/png";
};

type SampledAudioChunk = {
	startSeconds: number;
	endSeconds: number;
	bytes: Uint8Array;
	mimeType: "audio/wav" | "audio/mpeg";
};

export type SampledVideoWindow = {
	frames: SampledFrame[];
	audioChunks: SampledAudioChunk[];
};

export const MAX_VIDEO_FRAMES = 24;
const AUDIO_CHUNK_SECONDS = 10;
function unwrap<T>(
	result: { ok: true; value: T } | { ok: false; error: { message: string } },
) {
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

async function runBinary(
	{ env, context }: FfmpegConfig,
	binary: string,
	args: string[],
) {
	let stdout = "",
		stderr = "";
	const result = await env.exec(
		[binary, ...args],
		{
			timeout: 60,
			onOutput: (text, _ctx, info) => {
				if (info.stream === "stdout")
					stdout += text.slice(0, Math.max(0, 1048576 - stdout.length));
				else stderr += text.slice(0, Math.max(0, 400 - stderr.length));
			},
		},
		context,
	);
	if (!result.ok)
		throw new Error(
			"Cannot run " + binary + " in this environment: " + result.error.message,
		);
	if (result.value.exitCode !== 0)
		throw new Error(binary + " failed: " + (stderr || result.value.exitCode));
	return { stdout };
}

async function withTempDir<T>(
	{ env, context }: FfmpegConfig,
	fn: (dir: string) => Promise<T>,
): Promise<T> {
	const dir = unwrap(await env.createTempDir("pcc-media-", context));
	try {
		return await fn(dir);
	} finally {
		unwrap(
			await env.remove(
				dir,
				{ recursive: true, force: true },
				BACKGROUND_CONTEXT,
			),
		);
	}
}

function parseFrameRate(raw: unknown): number | null {
	if (typeof raw !== "string" || !raw.trim()) return null;
	const parts = raw.split("/");
	const numerator = Number(parts[0]);
	const denominator = parts.length === 2 ? Number(parts[1]) : 1;
	if (
		!Number.isFinite(numerator) ||
		!Number.isFinite(denominator) ||
		denominator <= 0 ||
		numerator <= 0
	) {
		return null;
	}
	return Math.round((numerator / denominator) * 1000) / 1000;
}

/** Probe a video file's duration, dimensions, frame rate, and audio stream presence via ffprobe. */
export async function probeVideo(
	input: string,
	options: FfmpegConfig,
): Promise<VideoMetadata | undefined> {
	const { ffprobePath: ffprobe = "ffprobe" } = options;
	const { stdout } = await runBinary(options, ffprobe, [
		"-v",
		"error",
		"-print_format",
		"json",
		"-show_format",
		"-show_streams",
		"-protocol_whitelist",
		"file",
		input,
	]);
	const parsed = JSON.parse(stdout) as {
		format?: { duration?: string | number };
		streams?: Array<{
			codec_type?: string;
			width?: number;
			height?: number;
			avg_frame_rate?: string;
			r_frame_rate?: string;
			duration?: string | number;
		}>;
	};
	const streams = parsed.streams ?? [];
	const videoStream = streams.find((s) => s.codec_type === "video");
	if (!videoStream && streams.some((s) => s.codec_type === "audio"))
		return undefined;
	if (!videoStream) {
		throw new Error("Input file does not contain a video stream");
	}
	const hasAudio = streams.some((s) => s.codec_type === "audio");
	const formatDuration = Number(parsed.format?.duration);
	const streamDuration = Number(videoStream.duration);
	const durationSeconds =
		Number.isFinite(formatDuration) && formatDuration > 0
			? formatDuration
			: Number.isFinite(streamDuration) && streamDuration > 0
				? streamDuration
				: 0;
	if (durationSeconds <= 0) {
		throw new Error("Could not determine video duration");
	}
	const width =
		typeof videoStream.width === "number" && videoStream.width > 0
			? videoStream.width
			: 0;
	const height =
		typeof videoStream.height === "number" && videoStream.height > 0
			? videoStream.height
			: 0;
	const sourceFps =
		parseFrameRate(videoStream.avg_frame_rate) ??
		parseFrameRate(videoStream.r_frame_rate);
	return { durationSeconds, width, height, sourceFps, hasAudio };
}

/** Extract bounded timestamped PNG frames and optional 10-second audio chunks from a video window. */
export async function sampleVideoWindow(
	input: string,
	params: {
		startSeconds: number;
		endSeconds: number;
		fps: number;
		maxDim: number;
		includeFrames: boolean;
		includeAudio: boolean;
	},
	options: FfmpegConfig,
): Promise<SampledVideoWindow> {
	const { env, context, ffmpegPath: ffmpeg = "ffmpeg" } = options;
	const { startSeconds, endSeconds, fps, maxDim, includeFrames, includeAudio } =
		params;
	const windowDuration = Math.max(0.05, endSeconds - startSeconds);
	if (includeAudio && windowDuration > 600)
		throw new Error(
			"Video audio exceeds 10 minutes. Select a shorter window or request frames only.",
		);

	return withTempDir(options, async (dir) => {
		const frames: SampledFrame[] = [];
		const audioChunks: SampledAudioChunk[] = [];

		if (includeFrames) {
			const framesDir = unwrap(await env.joinPath([dir, "frames"], context));
			const pattern = unwrap(
				await env.joinPath([framesDir, "frame-%04d.png"], context),
			);
			unwrap(await env.createDir(framesDir, {}, context));
			const vf = `fps=${fps}:round=up,scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease`;
			await runBinary(options, ffmpeg, [
				"-hide_banner",
				"-loglevel",
				"error",
				"-ss",
				startSeconds.toFixed(3),
				"-to",
				endSeconds.toFixed(3),
				"-protocol_whitelist",
				"file",
				"-i",
				input,
				"-vf",
				vf,
				"-frames:v",
				String(MAX_VIDEO_FRAMES),
				"-y",
				pattern,
			]);
			const names = unwrap(await env.listDir(framesDir, context))
				.map((f) => f.name)
				.filter((name) => name.endsWith(".png"))
				.sort();
			for (const [index, name] of names.entries()) {
				const data = unwrap(
					await env.readBinaryFile(
						unwrap(await env.joinPath([framesDir, name], context)),
						context,
					),
				);
				const ts = Math.min(
					endSeconds,
					Math.round((startSeconds + index / fps) * 1000) / 1000,
				);
				frames.push({
					timestampSeconds: ts,
					bytes: new Uint8Array(data),
					mimeType: "image/png",
				});
			}
		}

		if (includeAudio) {
			const useMp3 = windowDuration > 120;
			const targetExt = useMp3 ? ".mp3" : ".wav";
			const mimeType: "audio/wav" | "audio/mpeg" = useMp3
				? "audio/mpeg"
				: "audio/wav";
			const codecArgs = useMp3
				? ["-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3"]
				: ["-ac", "1", "-ar", "16000", "-f", "wav"];
			let chunkIndex = 0;
			for (
				let cursor = startSeconds;
				cursor < endSeconds - 0.025;
				cursor += AUDIO_CHUNK_SECONDS
			) {
				const chunkEnd = Math.min(endSeconds, cursor + AUDIO_CHUNK_SECONDS);
				const out = unwrap(
					await env.joinPath([dir, `audio-${chunkIndex}${targetExt}`], context),
				);
				chunkIndex++;
				await runBinary(options, ffmpeg, [
					"-hide_banner",
					"-loglevel",
					"error",
					"-ss",
					cursor.toFixed(3),
					"-to",
					chunkEnd.toFixed(3),
					"-protocol_whitelist",
					"file",
					"-i",
					input,
					"-vn",
					...codecArgs,
					"-y",
					out,
				]);
				const data = unwrap(await env.readBinaryFile(out, context));
				if (data.byteLength > 0) {
					audioChunks.push({
						startSeconds: Math.round(cursor * 1000) / 1000,
						endSeconds: Math.round(chunkEnd * 1000) / 1000,
						bytes: new Uint8Array(data),
						mimeType,
					});
				}
			}
		}

		return { frames, audioChunks };
	});
}

/** Slice or transcode an audio file to a supported MIME type and optional time window. */
export async function sliceAudio(
	input: string,
	params: {
		start?: number | undefined;
		end?: number | undefined;
		maxBytes: number;
		targetMime: "audio/wav" | "audio/mpeg";
	},
	options: FfmpegConfig,
): Promise<{ bytes: Uint8Array; mimeType: "audio/wav" | "audio/mpeg" }> {
	const { env, context, ffmpegPath: ffmpeg = "ffmpeg" } = options;
	const outExt = params.targetMime === "audio/mpeg" ? ".mp3" : ".wav";
	const codecArgs =
		params.targetMime === "audio/mpeg"
			? ["-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3"]
			: ["-ac", "1", "-ar", "16000", "-f", "wav"];
	return withTempDir(options, async (dir) => {
		const output = unwrap(
			await env.joinPath([dir, `output${outExt}`], context),
		);
		const args = ["-hide_banner", "-loglevel", "error"];
		if (params.start !== undefined) args.push("-ss", params.start.toFixed(3));
		if (params.end !== undefined) args.push("-to", params.end.toFixed(3));
		args.push(
			"-protocol_whitelist",
			"file",
			"-i",
			input,
			"-vn",
			...codecArgs,
			"-fs",
			String(params.maxBytes + 1),
			"-y",
			output,
		);
		await runBinary(options, ffmpeg, args);
		const encoded = unwrap(await env.readBinaryFile(output, context));
		if (encoded.byteLength === 0) {
			throw new Error("Audio slice produced an empty file");
		}
		if (encoded.byteLength > params.maxBytes) {
			throw new Error(
				`Audio exceeds ${Math.floor(params.maxBytes / (1024 * 1024))} MiB after slicing; pass a shorter start/end window`,
			);
		}
		return { bytes: new Uint8Array(encoded), mimeType: params.targetMime };
	});
}

/** Convert a HEIC/HEIF image to PNG via ffmpeg on the conversation machine. */
export async function convertHeicToPng(
	input: string,
	options: FfmpegConfig,
): Promise<Uint8Array> {
	const { env, context, ffmpegPath: ffmpeg = "ffmpeg" } = options;
	return withTempDir(options, async (dir) => {
		const output = unwrap(await env.joinPath([dir, "output.png"], context));
		await runBinary(options, ffmpeg, [
			"-hide_banner",
			"-loglevel",
			"error",
			"-protocol_whitelist",
			"file",
			"-i",
			input,
			"-frames:v",
			"1",
			"-y",
			output,
		]);
		return unwrap(await env.readBinaryFile(output, context));
	});
}
