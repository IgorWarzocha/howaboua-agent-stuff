// Unified media inspection (`view_media`) tool for howaboua.pcc.
// Uses WorkerRuntime.images and ffmpeg/ffprobe over ExecutionEnv.

import { Buffer } from "node:buffer";
import {
	describeImage,
	isImageDescriptionModel,
} from "../shared/image-description.ts";
import { readKnownImageThing } from "../shared/roam-media/images.ts";
import { chord, imageLimits } from "@earendil-works/pi-roam/v1/worker";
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
import type { ToolPresentations } from "../shared/roam-pcc/tool-presentation.ts";
import { convertHeicToPng } from "../shared/media/ffmpeg.ts";
import {
	isHeic,
	mediaFileName,
	mediaKind,
	RESOLUTION_MAX_DIM,
} from "../shared/media/files.ts";
import { inspectRecording } from "../shared/media/recording.ts";
import { mediaEnvironment } from "./environment.ts";
import {
	isModelInScope,
	modelOverrideKey,
	type ModelScopeMode,
} from "../model-scope.ts";

const mediaParameters = obj({
	path: opt(str()),
	image: opt(described(str(), "Image Thing ID instead of path")),
	resolution: opt(
		described(
			oneOf("low", "medium", "high", "original"),
			"Default: original for images, medium for video",
		),
	),
	start: opt(described(num(), "Seconds from start")),
	end: opt(described(num(), "Seconds from start")),
	fps: opt(num()),
	modalities: opt(arr(oneOf("frames", "audio"))),
});

function localMedia(rawPath: string | undefined) {
	const path = rawPath?.trim().replace(/^@/, "");
	if (!path) throw new Error("view_media requires a non-empty path");
	const name = mediaFileName(path);
	const media = mediaKind(path);
	if (!media) throw new Error("Unsupported media file " + name);
	return { ...media, path, name };
}

function outOfScopeMediaMessage(modelKey: string | null): string {
	return modelKey
		? `You can’t use view_media on this model (${modelKey}). Request an override via pi__things__workspace__request({ kind: "howaboua.pcc.settings", prefill: { input: { modelOverrides: { ${JSON.stringify(modelKey)}: true } } } }) for human approval.`
		: 'You can’t use view_media on this model. Request an override via pi__things__workspace__request({ kind: "howaboua.pcc.settings" }) for human approval.';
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

type MediaPart =
	| ImageContent
	| TextContent
	| { type: "audio"; bytes: Uint8Array; mimeType: string };

function mediaResult(parts: readonly MediaPart[]) {
	const output: (ImageContent | TextContent)[] = [];
	const structuredOutput = parts.map((part): JsonValue => {
		if (part.type === "audio")
			return {
				type: "audio",
				audio_url: `data:${part.mimeType};base64,${Buffer.from(part.bytes).toString("base64")}`,
			};
		output.push(part);
		return part.type === "text"
			? { type: "text", text: part.text }
			: {
					type: "image",
					image_url: `data:${part.mimeType};base64,${part.data}`,
				};
	});
	return { output, structuredOutput };
}

/** Builds the `view_media` harness tool bound to live PCC settings and `WorkerRuntime.images`. */
export function createViewMediaTool(options: MediaToolOptions): HarnessTool {
	return defineTool({
		name: agentTool(PccSettingsKind.name, "view_media"),
		description:
			"Inspect Image Things or local images, audio and videos. Video: get overview first, then narrow with start, end, fps and resolution",
		parameters: mediaParameters,
		replay: "unsafe",
		structuredOutputSchema: unknown(),
		subject: (args, outcome) => {
			if (!outcome) return {};
			const details = outcome.details;
			const metadata =
				details && typeof details === "object" && !Array.isArray(details)
					? details
					: undefined;
			const provider =
				metadata && "providerTool" in metadata ? metadata : undefined;
			const parts = outcome.structuredOutput;
			if (
				!provider &&
				!(metadata && "destination" in metadata) &&
				!(
					Array.isArray(parts) &&
					parts.some(
						(part) =>
							part &&
							typeof part === "object" &&
							"type" in part &&
							(part["type"] === "image" || part["type"] === "audio"),
					)
				)
			)
				return {};
			if (args.path === undefined) return provider ?? {};
			const path = provider ? args.path : args.path.trim().replace(/^@/, "");
			// Durable drops oversized subjects wholesale. Keep provider references intact.
			const subject = { ...provider, path };
			return path &&
				path.length <= 1024 &&
				JSON.stringify(subject).length <= 1024
				? subject
				: (provider ?? {});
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
				throw new Error(
					outOfScopeMediaMessage(
						modelOverrideKey(agent.model, options.getProviderType),
					),
				);
			}
			if ((args.image === undefined) === (args.path === undefined))
				throw new Error("Provide either path or image (Image Thing ID)");
			const viewer = providerViewer(agent, options.presentations());
			if (viewer) {
				if (Object.keys(args).some((key) => key !== "path" && key !== "image"))
					throw new Error(
						"This model accepts only path or image. Trim or resize the media first.",
					);
				const result = await api.executeTool(viewer.name, args, context);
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

			const media =
				args.image !== undefined
					? { kind: "thing" as const, id: args.image }
					: localMedia(args.path);
			const destination = config.imageDescriptionModel;
			const slash = destination.indexOf("/");
			const needsDescription =
				(media.kind === "thing" || media.kind === "image") &&
				model &&
				!model.input.includes("image");
			if (needsDescription && !config.viewImageFallback)
				throw new Error(
					'You can’t view images on this model. Request an override via pi__things__workspace__request({ kind: "howaboua.pcc.settings", prefill: { input: { viewImageFallback: true } } }) for human approval, or switch to a vision-capable model.',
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
					'You can’t view images because no vision-capable imageDescriptionModel is configured. Request an override via pi__things__workspace__request({ kind: "howaboua.pcc.settings", prefill: { input: { viewImageFallback: true } } }) so a person can pick a vision-capable imageDescriptionModel, or switch to a vision-capable model.',
				);
			const limits = imageLimits(vision ?? model);
			const prepare = async (
				bytes: Uint8Array,
				mimeType: string,
				maxDim: number,
				maxBytes = limits.maxBytes,
			) => {
				context.abortSignal?.throwIfAborted();
				const prepared = await options
					.getRuntime()
					.images.prepare(bytes, mimeType, {
						maxWidth: Math.min(maxDim, limits.maxWidth),
						maxHeight: Math.min(maxDim, limits.maxHeight),
						maxBytes: Math.min(maxBytes, limits.maxBytes),
					});
				if (!prepared)
					throw new Error(
						"Cannot decode image or fit it within this model's limits",
					);
				return prepared;
			};

			const inspectImage = async (
				name: string,
				sourceBytes: Uint8Array,
				mimeType: string,
			) => {
				const prepared = await prepare(
					sourceBytes,
					mimeType,
					RESOLUTION_MAX_DIM[args.resolution ?? "original"],
				);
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
							isError: true as const,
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
			};

			if (media.kind === "thing") {
				const { id } = media;
				if (!id) throw new Error("Provide an Image Thing ID");
				const image = await chord(
					(ctx) => readKnownImageThing(id, ctx),
					context,
				);
				if (!image) throw new Error("Image not found or unreadable: " + id);
				return inspectImage(
					image.name || id,
					Buffer.from(image.data, "base64"),
					image.format === "svg" ? "image/svg+xml" : "image/" + image.format,
				);
			}
			if (!api.env)
				throw new Error("view_media requires an execution environment");
			const { name, path } = media;
			const machine = mediaEnvironment(api.env, context);
			const resolved = await api.env.absolutePath(path, context);
			if (!resolved.ok) throw new Error(resolved.error.message);
			const input = resolved.value;
			const info = await api.env.fileInfo(input, context);
			if (!info.ok) throw new Error(info.error.message);
			if (media.kind === "image") {
				let sourceBytes: Uint8Array;
				let { mimeType } = media;
				if (isHeic(mimeType)) {
					sourceBytes = await convertHeicToPng(input, machine);
					mimeType = "image/png";
				} else sourceBytes = await machine.readFile(input);
				return inspectImage(name, sourceBytes, mimeType);
			}
			return mediaResult(
				await inspectRecording(
					{
						...args,
						path: input,
						name,
						bytes: info.value.size,
						kind: media.kind,
					},
					{
						env: machine,
						seesImages: !!model?.input.includes("image"),
						hearsAudio:
							!!agent.model &&
							options.allowAudio(
								agent.model.provider,
								model?.id ?? agent.model.modelId,
							),
						maxImages: model?.inputLimits?.images?.maxPerRequest,
						async prepareFrame({ bytes, mimeType }, { maxDim, maxBytes }) {
							const frame = await prepare(bytes, mimeType, maxDim, maxBytes);
							return { data: frame.data, mimeType: frame.mimeType };
						},
					},
				),
			);
		},
	});
}
