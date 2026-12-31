// Worker facet of howaboua.imagegen: registers `imagegen` over held `ModelProvider` credentials and ExecutionEnv.

import { Buffer } from "node:buffer";
import {
	agentTool,
	arr,
	bool,
	mayMake,
	contribute,
	defineFacet,
	type JsonValue,
	obj,
	oneOf,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	answered,
	makeAsAgents,
	againWhen,
	defineTool,
	type InterfaceHeld,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { saveGeneratedImages } from "./images/artifacts.ts";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	ImageKind,
	ImagegenAccess,
	ImagegenApiModel,
	ImagegenComplexity,
	ImagegenQuality,
	ImagegenSettingsKind,
} from "./contract.ts";
import { imageProvider, imageProviderReadiness } from "./images/provider.ts";
import { readLocalImage } from "./images/local.ts";
import { fetchCodexTool } from "./shared/codex-http/http.ts";
import {
	type ImageSource,
	ImageSources,
	readKnownImageThing,
	type ResolvedImage,
} from "./shared/roam-media/images.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import { buildImageRequest, type ImagegenArgs } from "./shared/request.ts";
import {
	imageRequestFailure,
	imageArtifactFailure,
	parseImageResponse,
	requireImageData,
} from "./shared/response.ts";
import { imagegenPreview, imagePreviewHints } from "./shared/preview.ts";
import { imagegenUsage } from "./shared/usage.ts";
import { IMAGE_MODEL, OUTPUT_FORMATS } from "./shared/image-options.ts";
import { imageToolContract, usageDescription } from "./images/tool-contract.ts";

const IMAGEGEN_TOOL = agentTool(ImagegenSettingsKind.name, "imagegen");
const STATUS_TOOL = agentTool(ImagegenSettingsKind.name, "status");
const StatusOutput = obj({
	enabled: bool(),
	access: ImagegenAccess,
	supportedFormats: arr(oneOf(...OUTPUT_FORMATS)),
	model: ImagegenApiModel,
	quality: ImagegenQuality,
	complexity: ImagegenComplexity,
	codexModel: str(),
	readiness: obj({ codex: bool(), openai: bool() }),
});

function hasAnyRequestField(args: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(args)) {
		if (value !== undefined && key !== "prompt") return true;
	}
	return false;
}

export default defineFacet((host, self) => {
	thingMention(self, ImageKind);
	const authorize = imageProvider();
	let imageSources: readonly ImageSource[] = [];

	host.serve(ImageSources, {
		compose: (table) => table.map(({ value }) => value),
	});
	contribute(host, "howaboua.imagegen.image-sources", (part) => {
		const sources = part.registry(ImageSources);
		const sync = () => {
			imageSources = sources.value ?? [];
		};
		part.on(sources, sync);
		sync();
	});
	contribute(host, "howaboua.imagegen.pcc-tools", (part) => {
		part.contribute(PccToolPresentation, {
			[IMAGEGEN_TOOL]: { alias: "generate_image", exposure: "deferred" },
			[STATUS_TOOL]: { alias: "imagegen_status", exposure: "deferred" },
		});
	});

	contribute(host, "howaboua.imagegen.worker", (object) => {
		const runtime = object.registry(WorkerRuntime);
		const sessionHarness = object.registry(SessionHarness);
		let heldProviders: readonly InterfaceHeld<typeof ModelProvider>[] = [];

		thingHarness(object, ModelProvider, (things) => {
			heldProviders = things.filter((item) => item.granted.has("use"));
			return {};
		});

		thingHarness(object, ImageKind);
		thingHarness(object, ImagegenSettingsKind, (things, { here }) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againAll(
				againWhen([use.enabled], (v) => v),
				againWhen([use.access], (v) => v),
				againWhen([use.model], (v) => v),
				againWhen([use.quality], (v) => v),
				againWhen([use.complexity], (v) => v),
				againWhen([use.codexModel], (v) => v),
			);
			const statusTool = defineTool({
				name: STATUS_TOOL,
				description:
					"Inspect active Imagegen settings, supported output formats, and Codex/OpenAI provider readiness.",
				parameters: obj({}),
				structuredOutputSchema: StatusOutput,
				replay: "safe",
				execute: async (_args, api, context) => {
					const agent = await api.agent(context).catch(() => undefined);
					const currentAccess = use.access.value;
					return answered({
						enabled: use.enabled.value,
						access: currentAccess,
						supportedFormats:
							currentAccess === "openai" ? [...OUTPUT_FORMATS] : ["png"],
						model: use.model.value,
						quality: use.quality.value,
						complexity: use.complexity.value,
						codexModel: use.codexModel.value.trim() || IMAGE_MODEL,
						readiness: imageProviderReadiness(
							heldProviders,
							agent?.model?.provider,
						),
					});
				},
			});
			if (!use.enabled.value) {
				return {
					description: "Imagegen (disabled here; inspect status)",
					tools: [statusTool],
					again,
				};
			}

			const access = use.access.value;
			const tool = defineTool({
				name: IMAGEGEN_TOOL,
				...imageToolContract(access),
				structuredOutputSchema: unknown(),
				replay: "unsafe",
				executionMode: "sequential",
				async execute(rawArgs, api, context) {
					context.abortSignal?.throwIfAborted();
					const args = rawArgs as Partial<ImagegenArgs> & {
						name?: string;
						image_ids?: string[];
						export_path?: string;
					};
					const currentAccess = use.access.value;
					const ids = args.image_ids ?? [];
					const read = async (id: string): Promise<ResolvedImage> => {
						const known = await chord(
							(ctx) => readKnownImageThing(id, ctx),
							context,
						);
						if (known) return known;
						for (const source of imageSources) {
							const found = await source(id, context);
							if (found) return found;
						}
						throw new Error("Image not found or unreadable: " + id);
					};
					if (args.export_path !== undefined) {
						if (
							ids.length !== 1 ||
							Object.keys(rawArgs).some(
								(key) => key !== "image_ids" && key !== "export_path",
							)
						)
							throw new Error(
								"Export requires only export_path and one image_ids entry.",
							);
						const env = api.env;
						if (!env)
							throw new Error("Export requires an execution environment.");
						const path = args.export_path;
						const original = await read(ids[0]!);
						if (!path.toLowerCase().endsWith("." + original.format))
							throw new Error(
								"Use the original file extension: ." + original.format,
							);
						const exists = await env.exists(path, context);
						if (!exists.ok) throw exists.error;
						if (exists.value) throw new Error("Export file already exists.");
						const result = await env.writeFile(
							path,
							Buffer.from(original.data, "base64"),
							context,
						);
						if (!result.ok) throw result.error;
						const text = "Exported image: " + path;
						return {
							output: [{ type: "text" as const, text }],
							structuredOutput: text,
							details: { paths: [path] } as JsonValue,
						};
					}
					if (args.prompt === undefined) {
						if (hasAnyRequestField(args)) {
							throw new Error(
								"imagegen requires a prompt. Call with {} for usage.",
							);
						}
						const usage = usageDescription(currentAccess);
						return {
							output: [{ type: "text" as const, text: usage }],
							structuredOutput: usage,
						};
					}
					if (!args.prompt.trim())
						throw new Error("imagegen requires a non-empty prompt.");

					if (!here.makes || !mayMake(here.makes.value, ImageKind))
						throw new Error(
							"Image creation is not permitted in this session. No request sent.",
						);
					const openai = currentAccess === "openai";
					if (
						!openai &&
						(args.gif ||
							args.size !== undefined ||
							(args.output_format !== undefined &&
								args.output_format !== "png"))
					) {
						throw new Error(
							'These output controls require OpenAI API access. With Codex, put size and aspect ratio in the prompt, or request an override via pi__things__workspace__request({ kind: "howaboua.imagegen.settings", prefill: { input: { access: "openai" } } }) for human approval.',
						);
					}
					const agent = await api.agent(context);
					const callingProviderId = agent.model?.provider;
					const currentModel = agent.model
						? api.models.getModel(agent.model.provider, agent.model.modelId)
						: undefined;
					const includeImages =
						!currentModel || currentModel.input.includes("image");

					const request = await buildImageRequest(
						{ ...args, prompt: args.prompt },
						openai
							? {
									access: "openai",
									model: use.model.value,
									quality: use.quality.value,
									complexity: use.complexity.value,
								}
							: {
									access: "codex",
									model: use.codexModel.value.trim() || IMAGE_MODEL,
								},
						{
							readLocal(path) {
								const env = api.env;
								if (!env)
									throw new Error(
										"Local image edits require an execution environment.",
									);
								return readLocalImage(path, env, context);
							},
							...(ids.length
								? {
										selected: () =>
											Promise.all(
												ids.map(async (id) => {
													const { format, data } = await read(id);
													if (format === "svg")
														throw new Error("SVG images cannot be edited.");
													return "data:image/" + format + ";base64," + data;
												}),
											),
									}
								: {}),
							async history() {
								const durable = sessionHarness.value?.durable;
								const conversation = durable
									? await durable.conversation(api.conversationId, context)
									: undefined;
								if (!conversation) {
									throw new Error(
										"Recent image selection requires an active conversation context reader.",
									);
								}
								return (await conversation.context(context)).messages;
							},
						},
					);
					const { baseUrl, headers, cookieStore } = await authorize(
						heldProviders,
						callingProviderId,
						openai,
						api.callId,
						context,
					);
					headers.set("accept", "application/json");
					const endpoint = baseUrl + "/images/" + request.operation;
					const response = await fetchCodexTool(endpoint, {
						method: "POST",
						headers,
						body: JSON.stringify(request.body),
						...(context.abortSignal ? { signal: context.abortSignal } : {}),
						...(cookieStore ? { cookieStore } : {}),
					}).catch((error: unknown) =>
						imageRequestFailure(error, context.abortSignal),
					);

					const parsed = parseImageResponse(response, openai, () =>
						openai
							? "OpenAI API access rejected (HTTP " +
								response.status +
								"). Check OpenAI credentials and image model access. No Codex request sent."
							: "Codex image generation access rejected (HTTP " +
								response.status +
								"). Check Codex OAuth sign-in in Settings.",
					);
					// Preserve validated billing on failure without exposing arbitrary provider fields.
					const metered = imagegenUsage(
						parsed,
						openai ? request.body.model : undefined,
					);
					try {
						const result = requireImageData(parsed, response);
						const saved = await saveGeneratedImages(
							result,
							request.format,
							runtime.value.images,
							includeImages,
							(data) =>
								chord(
									(ctx) =>
										makeAsAgents(
											here,
											undefined,
											ImageKind,
											{
												name:
													(args.name?.trim().replace(/\s+/g, " ") ||
														"Image " + crypto.randomUUID().slice(0, 8)) +
													"." +
													request.format,
												input: { format: request.format, data },
											},
											ctx,
										),
									context,
								),
						);
						const preview = saved.content[0];
						const hint = [
							"Generated image (" +
								request.format +
								") Thing IDs: " +
								saved.ids.join(", "),
							...imagePreviewHints(
								request.format,
								saved.content.length < saved.ids.length,
							),
						].join("\n");
						return {
							output: [
								{
									type: "text" as const,
									text: hint,
								},
								...saved.content,
							],
							structuredOutput: imagegenPreview(preview, hint),
							details: {
								ids: saved.ids,
								output_format: request.format,
								...result.metadata,
							},
							...(metered ? { usage: metered } : {}),
						};
					} catch (error) {
						const failure = imageArtifactFailure(error);
						if (metered === undefined) throw failure;
						return {
							isError: true,
							output: [{ type: "text" as const, text: failure.message }],
							usage: metered,
						};
					}
				},
			});

			return {
				description:
					"Create or edit images via Codex OAuth or OpenAI Images API",
				tools: [statusTool, tool],
				again,
			};
		});
	});
});
