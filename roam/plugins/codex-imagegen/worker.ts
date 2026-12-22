// Worker facet of howaboua.imagegen: registers `imagegen` over held `ModelProvider` credentials and ExecutionEnv.

import { Buffer } from "node:buffer";
import {
	agentTool,
	mayMake,
	contribute,
	defineFacet,
	type JsonValue,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	makeAsAgents,
	getThingWith,
	againWhen,
	defineTool,
	type InterfaceHeld,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { saveGeneratedImages } from "./images/artifacts.ts";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import { ImageKind, ImageId, ImagegenSettingsKind } from "./contract.ts";
import { imageProvider } from "./images/provider.ts";
import { readLocalImage } from "./images/local.ts";
import { fetchCodexTool } from "./shared/codex-http/http.ts";
import { buildImageRequest, type ImagegenArgs } from "./shared/request.ts";
import { parseImageResponse, requireImageData } from "./shared/response.ts";
import { imagegenPreview } from "./shared/preview.ts";
import { imagegenUsage } from "./shared/usage.ts";
import { IMAGE_MODEL } from "./shared/image-options.ts";
import { imageToolContract, usageDescription } from "./images/tool-contract.ts";

function hasAnyRequestField(args: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(args)) {
		if (value !== undefined && key !== "prompt") return true;
	}
	return false;
}

export default defineFacet((host, self) => {
	thingMention(self, ImageKind);
	const authorize = imageProvider();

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
			if (!use.enabled.value) return { again };

			const access = use.access.value;
			const tool = defineTool({
				name: agentTool(ImagegenSettingsKind.name, "imagegen"),
				...imageToolContract(access),
				structuredOutputSchema: unknown(),
				replay: "unsafe",
				executionMode: "sequential",
				async execute(rawArgs, api, context) {
					context.abortSignal?.throwIfAborted();
					const args = rawArgs as Partial<ImagegenArgs> & {
						name?: string;
						image_ids?: ImageId[];
						export_path?: string;
					};
					const currentAccess = use.access.value;
					const ids = args.image_ids ?? [];
					const read = (id: ImageId) =>
						chord(
							async (ctx) =>
								(await getThingWith(ImageKind, id, "read", ctx)).readImage(
									{},
									ctx,
								),
							context,
						);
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
					const env = api.env;
					if (!env)
						throw new Error(
							"imagegen requires a conversation execution environment.",
						);

					if (!here.makes || !mayMake(here.makes.value, ImageKind))
						throw new Error(
							"Image creation is not permitted in this session. No request sent.",
						);
					const openai = currentAccess === "openai";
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
							readLocal: (path) => readLocalImage(path, env, context),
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
					let response: Awaited<ReturnType<typeof fetchCodexTool>>;
					try {
						response = await fetchCodexTool(endpoint, {
							method: "POST",
							headers,
							body: JSON.stringify(request.body),
							...(context.abortSignal ? { signal: context.abortSignal } : {}),
							...(cookieStore ? { cookieStore } : {}),
						});
					} catch (error) {
						context.abortSignal?.throwIfAborted();
						const detail =
							error instanceof Error ? error.message : String(error);
						throw new Error(
							`Image request failed or was interrupted. Remote outcome is unknown; do not replay automatically: ${detail}`,
							{ cause: error },
						);
					}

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
						const saved = await saveGeneratedImages(
							requireImageData(parsed, response.redact),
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
						const hint =
							"Generated image (" +
							request.format +
							") Thing IDs: " +
							saved.ids.join(", ");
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
							},
							...(metered ? { usage: metered } : {}),
						};
					} catch (error) {
						const message = `Image service returned success, but decoding or saving artifacts failed. Do not replay this request: ${
							error instanceof Error ? error.message : String(error)
						}`;
						if (metered === undefined) {
							throw new Error(message, { cause: error });
						}
						return {
							isError: true,
							output: [{ type: "text" as const, text: message }],
							usage: metered,
						};
					}
				},
			});

			return {
				description:
					"Create or edit images via Codex OAuth or OpenAI Images API",
				tools: [tool],
				again,
			};
		});
	});
});
