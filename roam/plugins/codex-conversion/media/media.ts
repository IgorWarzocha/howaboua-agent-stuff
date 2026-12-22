// Unified local media inspection (`view_media`) tool for howaboua.pcc.
// Uses WorkerRuntime.images and ffmpeg/ffprobe over ExecutionEnv.

import { Buffer } from "node:buffer";
import {
	describeImage,
	isImageDescriptionModel,
} from "../shared/image-description.ts";
import { imageLimits } from "@earendil-works/pi-roam/v1/worker";
import {
	agentTool,
	arr,
	described,
	type Context,
	unknown,
	type JsonValue,
	num,
	obj,
	oneOf,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import type {
	ImageContent,
	TextContent,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { PccSettingsKind } from "../contract.ts";
import { providerViewer } from "../catalog/translation.ts";
import type { ToolPresentations } from "../tool-presentation.ts";
import {
	convertHeicToPng,
	type FfmpegConfig,
	MAX_VIDEO_FRAMES,
	probeVideo,
	sampleVideoWindow,
	sliceAudio,
} from "./ffmpeg.ts";
import { isModelInScope, type ModelScopeMode } from "../model-scope.ts";

type MediaResolution = "low" | "medium" | "high" | "original";

const AUDIO_SLICE_LIMIT_BYTES = 128 * 1024 * 1024;
const VIDEO_INPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const AUDIO_OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;
const AUDIO_UNAVAILABLE =
	"You can’t hear audio on this model. Only GPT-6.3 Astra through Howaboua Codex can.";

const IMAGE_EXTS = new Map<string, string>([
	[".png", "image/png"],
	[".jpg", "image/jpeg"],
	[".jpeg", "image/jpeg"],
	[".webp", "image/webp"],
	[".gif", "image/gif"],
	[".heic", "image/heic"],
	[".heif", "image/heif"],
]);

const AUDIO_EXTS = new Set([
	".wav",
	".mp3",
	".m4a",
	".aac",
	".ogg",
	".flac",
	".aiff",
]);
const VIDEO_EXTS = new Set([
	".mp4",
	".mov",
	".webm",
	".mpeg",
	".mpg",
	".mkv",
	".avi",
	".m4v",
]);

const RESOLUTION_MAX_DIM: Record<MediaResolution, number> = {
	low: 384,
	medium: 640,
	high: 1024,
	original: 1920,
};

const mediaParameters = obj({
	path: str(),
	resolution: opt(oneOf("low", "medium", "high", "original")),
	start: opt(described(num(), "Seconds from start")),
	end: opt(described(num(), "Seconds from start")),
	fps: opt(num()),
	modalities: opt(arr(oneOf("frames", "audio"))),
});

const OUT_OF_SCOPE_MEDIA_MESSAGE =
	"You can’t use view_media on this model. The user can allow it under PCC model scope.";

function fileExt(path: string): string {
	const name = path.slice(
		Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
	);
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

function fileName(path: string): string {
	return path.slice(
		Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
	);
}

function formatDuration(seconds: number): string {
	if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	const mins = Math.floor(Math.round(seconds) / 60);
	return `${mins}m${String(Math.round(seconds) % 60).padStart(2, "0")}s`;
}

export interface MediaToolOptions {
	readonly presentations: () => ToolPresentations;
	readonly allowAudio: (provider: string, modelId: string) => boolean;
	readonly getRuntime: () => WorkerRuntime;
	readonly getProviderType: (providerId: string) => string | undefined;
	readonly getConfig: () => {
		viewImageFallback: boolean;
		imageDescriptionModel: string;
		modelScope: ModelScopeMode;
		modelOverrides: Readonly<Record<string, boolean>>;
	};
}

function mediaResult(
	output: (ImageContent | TextContent)[],
	audio: readonly {
		mimeType: string;
		bytes: Uint8Array;
		startSeconds?: number;
		endSeconds?: number;
	}[] = [],
) {
	const structuredOutput = output.map((block): JsonValue =>
		block.type === "text"
			? { type: "text", text: block.text }
			: {
					type: "image",
					image_url: "data:" + block.mimeType + ";base64," + block.data,
				},
	);
	for (const clip of audio) {
		if (clip.startSeconds !== undefined)
			structuredOutput.push({
				type: "text",
				text: "[audio " + clip.startSeconds + "s.." + clip.endSeconds + "s]",
			});
		structuredOutput.push({
			type: "audio",
			audio_url:
				"data:" +
				clip.mimeType +
				";base64," +
				Buffer.from(clip.bytes).toString("base64"),
		});
	}
	return { output, structuredOutput };
}

/** Builds the `view_media` harness tool bound to live PCC settings and `WorkerRuntime.images`. */
export function createViewMediaTool(options: MediaToolOptions): HarnessTool {
	return defineTool({
		name: agentTool(PccSettingsKind.name, "view_media"),
		description:
			"Inspect local images, audio and videos. Video: get overview first, then narrow with start, end, fps and resolution",
		parameters: mediaParameters,
		replay: "unsafe",
		structuredOutputSchema: unknown(),
		subject: (_args, outcome) => {
			const details = outcome?.details;
			return details &&
				typeof details === "object" &&
				!Array.isArray(details) &&
				"providerTool" in details
				? details
				: {};
		},

		async execute(args, api, context: Context) {
			const config = options.getConfig();
			const agent = await api.agent(context);
			const model = agent.model
				? api.models.getModel(agent.model.provider, agent.model.modelId)
				: undefined;
			if (
				!isModelInScope(
					model
						? {
								provider: model.provider,
								providerType: options.getProviderType(model.provider),
								api: model.api,
								id: model.id,
							}
						: agent.model
							? {
									provider: agent.model.provider,
									providerType: options.getProviderType(agent.model.provider),
									id: agent.model.modelId,
								}
							: undefined,
					config.modelScope,
					config.modelOverrides,
				)
			) {
				throw new Error(OUT_OF_SCOPE_MEDIA_MESSAGE);
			}
			if (!api.env)
				throw new Error("view_media requires an execution environment");
			const viewer = providerViewer(agent, options.presentations());
			if (viewer) {
				if (Object.keys(args).some((key) => key !== "path"))
					throw new Error(
						"This model accepts only path. Trim or resize the media first.",
					);
				const result = await api.executeTool(
					viewer.name,
					{ path: args.path },
					context,
				);
				if (result.isError || typeof result.structuredOutput !== "string")
					throw new Error(
						result.diagnostics.map((d) => d.message).join("\n") ||
							"Media attachment failed",
					);
				return {
					output: [{ type: "text" as const, text: result.structuredOutput }],
					structuredOutput: result.structuredOutput,
					details: { ...result.subject, providerTool: viewer.name },
				};
			}

			const cleanPath = args.path.trim().replace(/^@/, "");
			if (!cleanPath) throw new Error("view_media requires a non-empty path");
			const ext = fileExt(cleanPath);
			const name = fileName(cleanPath);
			const resolution: MediaResolution = args.resolution ?? "medium";
			const maxDim = RESOLUTION_MAX_DIM[resolution];
			const ffmpegConfig: FfmpegConfig = {
				env: api.env,
				context,
			};
			const destination = config.imageDescriptionModel;
			const slash = destination.indexOf("/");
			const needsDescription =
				IMAGE_EXTS.has(ext) && model && !model.input.includes("image");
			if (needsDescription && !config.viewImageFallback)
				throw new Error(
					"You can’t view images. Tell the user to turn on Image description fallback in PCC settings or switch models.",
				);
			const vision =
				needsDescription && slash > 0
					? api.models.getModel(
							destination.slice(0, slash),
							destination.slice(slash + 1),
						)
					: undefined;
			if (needsDescription && !isImageDescriptionModel(vision))
				throw new Error(
					"You can’t view images. Tell the user to choose an Image description model that supports images in PCC settings.",
				);
			const limits = imageLimits(vision ?? model);
			const prepare = async (bytes: Uint8Array, mimeType: string) => {
				context.abortSignal?.throwIfAborted();
				const prepared = await options
					.getRuntime()
					.images.prepare(bytes, mimeType, {
						maxWidth: Math.min(maxDim, limits.maxWidth),
						maxHeight: Math.min(maxDim, limits.maxHeight),
						maxBytes: limits.maxBytes,
					});
				if (!prepared)
					throw new Error(
						"Cannot decode image or fit it within this model's limits",
					);
				return prepared;
			};

			if (!IMAGE_EXTS.has(ext) && !AUDIO_EXTS.has(ext) && !VIDEO_EXTS.has(ext))
				throw new Error("Unsupported media file extension " + (ext || name));
			const resolved = await api.env.absolutePath(cleanPath, context);
			if (!resolved.ok) throw new Error(resolved.error.message);
			const input = resolved.value;
			const info = await api.env.fileInfo(input, context);
			if (!info.ok) throw new Error(info.error.message);
			if (IMAGE_EXTS.has(ext)) {
				let sourceBytes: Uint8Array;
				let mimeType = IMAGE_EXTS.get(ext) ?? "image/png";
				if (ext === ".heic" || ext === ".heif") {
					sourceBytes = await convertHeicToPng(input, ffmpegConfig);
					mimeType = "image/png";
				} else {
					const readRes = await api.env.readBinaryFile(input, context);
					if (!readRes.ok) throw new Error(readRes.error.message);
					sourceBytes = readRes.value;
				}
				const prepared = await prepare(sourceBytes, mimeType);
				const { data: finalData, mimeType: finalMime } = prepared;
				if (vision) {
					context.abortSignal?.throwIfAborted();
					const current = options.getConfig();
					if (
						!current.viewImageFallback ||
						current.imageDescriptionModel !== destination
					)
						throw new Error("Image description settings changed.");
					const result = await describeImage(
						{ data: finalData, mimeType: finalMime },
						destination,
						context.abortSignal,
						(input, settings) =>
							api.models.completeSimple(vision, input, settings),
					);
					if ("error" in result)
						return {
							isError: true,
							output: [{ type: "text" as const, text: result.error }],
							usage: result.usage,
						};
					return {
						...mediaResult([{ type: "text", text: result.description }]),
						details: { destination },
						usage: result.usage,
					};
				}
				const note = prepared.resized
					? `Image ${name} (${prepared.resized.from.width}x${prepared.resized.from.height} -> ${prepared.resized.to.width}x${prepared.resized.to.height}, ${finalMime}).`
					: `Image ${name} (${finalMime}, ${Math.round(sourceBytes.byteLength / 1024)} KB).`;
				return mediaResult([
					{ type: "text" as const, text: note },
					{ type: "image" as const, data: finalData, mimeType: finalMime },
				]);
			}

			if (VIDEO_EXTS.has(ext) && info.value.size > VIDEO_INPUT_LIMIT_BYTES)
				throw new Error("Video exceeds 256 MiB");
			const meta = VIDEO_EXTS.has(ext)
				? await probeVideo(input, ffmpegConfig)
				: undefined;
			const allowAudio =
				!!agent.model &&
				options.allowAudio(
					agent.model.provider,
					model?.id ?? agent.model.modelId,
				);
			if (!meta) {
				if (!allowAudio)
					return mediaResult([{ type: "text", text: AUDIO_UNAVAILABLE }]);
				if (info.value.size > AUDIO_SLICE_LIMIT_BYTES) {
					throw new Error(
						`Audio file \`${cleanPath}\` exceeds ${AUDIO_SLICE_LIMIT_BYTES / (1024 * 1024)} MiB`,
					);
				}
				const targetMime =
					(args.end ?? 0) - (args.start ?? 0) > 120
						? "audio/mpeg"
						: "audio/wav";
				const sliced = await sliceAudio(
					input,
					{
						start: args.start,
						end: args.end,
						maxBytes: AUDIO_OUTPUT_LIMIT_BYTES,
						targetMime,
					},
					ffmpegConfig,
				);
				const windowLabel =
					args.start !== undefined || args.end !== undefined
						? ` [${args.start ?? 0}s..${args.end ?? "end"}s]`
						: "";
				const text = `Audio ${name}${windowLabel}: ${sliced.mimeType}, ${Math.round(sliced.bytes.byteLength / 1024)} KB.`;
				return mediaResult([{ type: "text", text }], [sliced]);
			}

			const startSeconds = Math.max(
				0,
				Math.min(args.start ?? 0, meta.durationSeconds),
			);
			const endSeconds = Math.max(
				startSeconds + 0.05,
				Math.min(args.end ?? meta.durationSeconds, meta.durationSeconds),
			);
			const span = endSeconds - startSeconds;
			const defaultFps = Math.max(0.05, Math.min(1, 8 / Math.max(span, 1)));
			const fps = Math.max(0.02, Math.min(4, args.fps ?? defaultFps));
			const modalities =
				args.modalities ?? (meta.hasAudio ? ["frames", "audio"] : ["frames"]);
			const wantsFrames = modalities.includes("frames");
			const wantsAudio = modalities.includes("audio") && meta.hasAudio;
			const includeFrames = wantsFrames && !!model?.input.includes("image");
			const includeAudio = wantsAudio && allowAudio;
			const notices: TextContent[] = [];
			if (wantsFrames && !includeFrames)
				notices.push({
					type: "text",
					text: "Video frames require a model that accepts images.",
				});
			if (wantsAudio && !includeAudio)
				notices.push({ type: "text", text: AUDIO_UNAVAILABLE });
			if (!includeFrames && !includeAudio && notices.length)
				return mediaResult(notices);
			const sampled = await sampleVideoWindow(
				input,
				{
					startSeconds,
					endSeconds,
					fps,
					maxDim,
					includeFrames,
					includeAudio,
				},
				ffmpegConfig,
			);
			const output: (TextContent | ImageContent)[] = [
				...notices,
				{
					type: "text",
					text: `Video ${name}: ${formatDuration(meta.durationSeconds)} (${meta.width}x${meta.height}, ${meta.sourceFps ?? "?"} fps, audio=${meta.hasAudio}). Window ${startSeconds.toFixed(1)}s..${endSeconds.toFixed(1)}s @ ${fps.toFixed(2)} fps -> ${sampled.frames.length} frame(s), ${sampled.audioChunks.length} audio chunk(s) (max ${MAX_VIDEO_FRAMES} frames).`,
				},
			];
			for (const frame of sampled.frames) {
				const prepared = await prepare(frame.bytes, frame.mimeType);
				output.push({
					type: "text",
					text: `[t=${frame.timestampSeconds.toFixed(2)}s]`,
				});
				output.push({
					type: "image",
					data: prepared.data,
					mimeType: prepared.mimeType,
				});
			}
			return mediaResult(output, sampled.audioChunks);
		},
	});
}
