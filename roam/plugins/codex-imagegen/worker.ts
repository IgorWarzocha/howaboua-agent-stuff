// Worker facet of howaboua.imagegen: registers `imagegen` over held `ModelProvider` credentials and ExecutionEnv.

import { Buffer } from "node:buffer";
import {
	agentTool,
	mayMake,
	arr,
	bool,
	contribute,
	defineFacet,
	described,
	int,
	type JsonValue,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	ModelProvider,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import {
	chord,
	type Usage,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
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
import { type ImageResponse, saveGeneratedImages } from "./artifacts.ts";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	ImageKind,
	ImageId,
	type ImagegenAccess,
	ImagegenSettingsKind,
} from "./contract.ts";
import { ChatGptCloudflareCookieStore, fetchImagegen } from "./http.ts";
import {
	buildCodexImageRequest,
	buildOpenAIImageRequest,
	type ImagegenApiSettings,
	type ImagegenArgs,
} from "./request.ts";
import { recentConversationImageUrls } from "./shared/history.ts";
import { imagegenPreview } from "./shared/preview.ts";
import { imagegenUsage } from "./shared/usage.ts";
import {
	IMAGE_MODEL,
	MAX_EDIT_IMAGES,
	OUTPUT_FORMATS,
} from "./shared/image-options.ts";

const DEFAULT_CODEX_BASE_URL = "https://chatgpt.com/backend-api";
const OPENAI_API_BASE_URL = "https://api.openai.com/v1";
const CODEX_TOOL_ORIGINATOR = "codex_cli_rs";
const JWT_CLAIM_PATH = "https://api.openai.com/auth";
const SELECTOR_GUIDANCE =
	"Creates session Image Things. For edits choose one source: image_ids, local paths or a recent image count. Export one image_ids entry with export_path and no prompt.";
const INTERNAL_HEADER_PREFIX = "x-howaboua-";

const SHARED_PROPERTIES = {
	name: opt(
		described(
			str({ min: 1, max: 64 }),
			"Short descriptive name for the new Image Thing, without an extension.",
		),
	),
	image_ids: opt(
		described(
			arr(ImageId, { min: 1, max: MAX_EDIT_IMAGES }),
			"Image Thing IDs in edit order.",
		),
	),
	export_path: opt(
		described(
			str({ min: 1 }),
			"New file for the original image, only on explicit request.",
		),
	),
	prompt: opt(
		described(str(), "Image prompt; include target aspect ratio and quality."),
	),
	transparent_background: opt(
		described(
			bool(),
			"True for transparency or cutouts; for edits preserve existing transparency unless asked to change it.",
		),
	),
	referenced_image_paths: opt(
		described(
			union([arr(str(), { max: MAX_EDIT_IMAGES }), nul()]),
			"Local edit target paths (up to 5).",
		),
	),
	num_last_images_to_include: opt(
		described(
			union([int({ min: 1, max: MAX_EDIT_IMAGES }), nul()]),
			"Smallest recent conversation image count to edit (1 to 5).",
		),
	),
};

const CODEX_PARAMETERS = obj(SHARED_PROPERTIES);

const OPENAI_PARAMETERS = obj({
	...SHARED_PROPERTIES,
	output_format: opt(
		described(
			oneOf(...OUTPUT_FORMATS),
			"Output format (GIF and SVG are generation only).",
		),
	),
	size: opt(described(str(), "auto or WIDTHxHEIGHT (multiples of 16).")),
	gif: opt(
		described(
			obj({
				frame_count: opt(int({ min: 2, max: 64 })),
				frame_duration_ms: opt(int({ min: 20, max: 2000 })),
			}),
			"Animated GIF controls; omit for API defaults.",
		),
	),
});

function headerValue(
	headers: Readonly<Record<string, string | null>> | undefined,
	name: string,
): string | undefined {
	if (!headers) return undefined;
	const lower = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lower && typeof value === "string") return value;
	}
	return undefined;
}

function extractBearer(
	headers: Readonly<Record<string, string | null>> | undefined,
): string | undefined {
	const auth = headerValue(headers, "authorization");
	const match = auth?.match(/^Bearer\s+(.+)$/i);
	return match?.[1]?.trim() || undefined;
}

function extractAccountId(token: string): string {
	try {
		const payload = token.split(".")[1];
		if (!payload) throw new Error("Missing JWT payload");
		const claims = JSON.parse(
			Buffer.from(payload, "base64url").toString("utf8"),
		) as Record<string, unknown>;
		const auth = claims[JWT_CLAIM_PATH];
		const accountId =
			auth && typeof auth === "object"
				? (auth as Record<string, unknown>).chatgpt_account_id
				: undefined;
		if (typeof accountId !== "string" || !accountId)
			throw new Error("Missing account ID");
		return accountId;
	} catch {
		throw new Error(
			"Codex account identity unavailable. Ask the user to check their Codex OAuth sign-in in Settings.",
		);
	}
}

function resolveCodexBaseUrl(modelBaseUrl: string | undefined): string {
	const normalized = (modelBaseUrl?.trim() || DEFAULT_CODEX_BASE_URL).replace(
		/\/+$/,
		"",
	);
	try {
		const url = new URL(normalized);
		if (url.pathname === "" || url.pathname === "/")
			return `${normalized}/api/codex`;
	} catch {
		// Keep string-only normalization below.
	}
	if (normalized.endsWith("/codex/responses"))
		return normalized.slice(0, -"/responses".length);
	if (normalized.endsWith("/codex")) return normalized;
	if (normalized.endsWith("/backend-api") || normalized.endsWith("/api"))
		return `${normalized}/codex`;
	return normalized;
}

function codexUserAgent(): string {
	const platform =
		process.platform === "darwin"
			? "Mac OS"
			: process.platform === "win32"
				? "Windows"
				: process.platform === "linux"
					? "Linux"
					: process.platform;
	const arch = process.arch === "arm64" ? "arm64" : process.arch;
	const terminal =
		process.env.TERM_PROGRAM?.trim() || process.env.TERM?.trim() || "unknown";
	return `${CODEX_TOOL_ORIGINATOR}/0.0.0 (${platform} unknown; ${arch}) ${terminal}`;
}

function copyCleanHeaders(
	target: Headers,
	source: Readonly<Record<string, string | null>> | undefined,
): void {
	if (!source) return;
	for (const [key, value] of Object.entries(source)) {
		if (value === null) continue;
		const lower = key.toLowerCase();
		if (lower.startsWith(INTERNAL_HEADER_PREFIX)) continue;
		if (
			lower === "authorization" ||
			lower === "chatgpt-account-id" ||
			lower === "content-type"
		)
			continue;
		target.set(key, value);
	}
}

function parseImageResponse(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("failed to decode image generation response");
	}
}

function requireImageData(
	parsed: unknown,
	usage: JsonValue | undefined,
): ImageResponse {
	if (
		!parsed ||
		typeof parsed !== "object" ||
		!("data" in parsed) ||
		!Array.isArray(parsed.data)
	) {
		throw new Error("image generation returned no image data");
	}
	const data = parsed.data.map((item: unknown) => {
		if (
			!item ||
			typeof item !== "object" ||
			!("b64_json" in item) ||
			typeof item.b64_json !== "string" ||
			!item.b64_json.length
		) {
			throw new Error("image generation returned no image data");
		}
		return { b64_json: item.b64_json };
	});
	const result: ImageResponse = { data };
	const metadata = parsed as Record<string, unknown>;
	for (const key of ["background", "quality", "size"] as const) {
		if (key in metadata) {
			const value = metadata[key];
			if (typeof value !== "string" && value !== null) {
				throw new Error(`image generation returned invalid ${key}`);
			}
			result[key] = value;
		}
	}
	if (usage !== undefined) result.usage = usage;
	return result;
}

function apiErrorMessage(text: string): string {
	try {
		const parsed = JSON.parse(text) as unknown;
		if (!parsed || typeof parsed !== "object" || !("error" in parsed))
			return "";
		const error = (parsed as { error?: unknown }).error;
		if (!error || typeof error !== "object" || !("message" in error)) return "";
		const message = (error as { message?: unknown }).message;
		return typeof message === "string" ? `: ${message.slice(0, 600)}` : "";
	} catch {
		return "";
	}
}

function isCanonicalOpenAIUrl(url: string | undefined): boolean {
	return url === undefined || url.replace(/\/+$/, "") === OPENAI_API_BASE_URL;
}

function pickCodexProvider(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	callingProviderId: string | undefined,
): InterfaceHeld<typeof ModelProvider> | undefined {
	const isCodex = (item: InterfaceHeld<typeof ModelProvider>) =>
		item.ref.state.value.kind === "live" &&
		item.ref.info.value.providerType === "openai-codex" &&
		item.ref.info.value.method === "oauth";
	if (callingProviderId) {
		const current = held.find(
			(item) => item.thing === callingProviderId && isCodex(item),
		);
		if (current) return current;
	}
	return (
		held.find(
			(item) =>
				isCodex(item) && item.kind === "howaboua.openai-responses.provider",
		) ?? held.find((item) => isCodex(item))
	);
}

function pickOpenAIProvider(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	callingProviderId: string | undefined,
): InterfaceHeld<typeof ModelProvider> | undefined {
	const isOpenAIApiKey = (item: InterfaceHeld<typeof ModelProvider>) =>
		item.ref.state.value.kind === "live" &&
		item.ref.info.value.providerType === "openai" &&
		item.ref.info.value.method === "api_key";
	if (callingProviderId) {
		const current = held.find(
			(item) => item.thing === callingProviderId && isOpenAIApiKey(item),
		);
		if (current) return current;
	}
	return (
		held.find(
			(item) => isOpenAIApiKey(item) && item.kind === "pi.providers.openai",
		) ?? held.find((item) => isOpenAIApiKey(item))
	);
}

async function authorizeProvider(
	target: InterfaceHeld<typeof ModelProvider>,
	context: Parameters<
		NonNullable<InterfaceHeld<typeof ModelProvider>["ref"]["authorize"]>
	>[1],
): Promise<RequestAuth> {
	const use = withTicks(target.ref, "use");
	if (!use) {
		throw new Error(
			`Image generation provider ${target.ref.info.value.providerName} is no longer usable here.`,
		);
	}
	try {
		return await use.authorize({}, context);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (/needs-model/i.test(message)) {
			throw new Error(
				`Provider ${target.ref.info.value.providerName} uses a custom model configuration that cannot be authorized without a model id. Sign in with standard provider auth or use Howaboua Codex.`,
			);
		}
		throw new Error(
			`Failed to authorize ${target.ref.info.value.providerName}: ${message}`,
		);
	}
}

function validateGifArgs(gif: ImagegenArgs["gif"]): void {
	if (!gif) return;
	if (gif.frame_duration_ms !== undefined && gif.frame_duration_ms % 10 !== 0) {
		throw new Error("gif.frame_duration_ms must be a multiple of 10.");
	}
}

function hasAnyRequestField(args: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(args)) {
		if (value !== undefined && key !== "prompt") return true;
	}
	return false;
}

function usageDescription(access: ImagegenAccess): string {
	return access === "openai"
		? `${SELECTOR_GUIDANCE} OpenAI API supports png, jpeg, webp, gif, and svg outputs (gif/svg generation only), size, and gif controls.`
		: `${SELECTOR_GUIDANCE} Codex OAuth generates and edits PNG images. Describe size and aspect ratio in the prompt.`;
}

export default defineFacet((host, self) => {
	thingMention(self, ImageKind);
	const cookies = new Map<string, ChatGptCloudflareCookieStore>();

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
				subject: (_args, result) => {
					const data = result?.details;
					if (
						data &&
						typeof data === "object" &&
						!Array.isArray(data) &&
						Array.isArray(data.paths) &&
						JSON.stringify(data.paths).length < 950
					)
						return { paths: data.paths } as Record<string, JsonValue>;
					const ids: string[] = [];
					if (
						data &&
						typeof data === "object" &&
						!Array.isArray(data) &&
						Array.isArray(data.ids)
					)
						for (const id of data.ids) {
							if (
								typeof id !== "string" ||
								JSON.stringify({ ids: [...ids, id] }).length > 1024
							)
								break;
							ids.push(id);
						}
					return { ids };
				},
				description: `Generate or edit images. Call with {} for usage. ${usageDescription(access)} In Code or Notebook, use text(result) for a string or generatedImage(result) for an image. Never print base64.`,
				parameters: access === "openai" ? OPENAI_PARAMETERS : CODEX_PARAMETERS,
				structuredOutputSchema: unknown(),
				replay: "unsafe",
				executionMode: "sequential",
				async execute(rawArgs, api, context) {
					context.abortSignal?.throwIfAborted();
					const args = rawArgs as {
						prompt?: string;
						name?: string;
						image_ids?: ImageId[];
						export_path?: string;
						output_format?: ImagegenArgs["output_format"];
						size?: string;
						gif?: ImagegenArgs["gif"];
						transparent_background?: boolean;
						referenced_image_paths?: string[] | null;
						num_last_images_to_include?: number | null;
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
					if (
						!openai &&
						(args.size ||
							args.gif ||
							(args.output_format && args.output_format !== "png"))
					) {
						throw new Error(
							"These output controls require OpenAI API access. Switch Access in Imagegen settings. With Codex, put size and aspect ratio in the prompt.",
						);
					}
					if (openai) validateGifArgs(args.gif);

					const agent = await api.agent(context);
					const callingProviderId = agent.model?.provider;
					const currentModel = agent.model
						? api.models.getModel(agent.model.provider, agent.model.modelId)
						: undefined;
					const includeImages =
						!currentModel || currentModel.input.includes("image");

					let recentImages: string[] | undefined;
					if (ids.length) {
						if (
							args.referenced_image_paths?.length ||
							args.num_last_images_to_include != null
						)
							throw new Error("Choose one image source.");
						recentImages = await Promise.all(
							ids.map(async (id) => {
								const { format, data } = await read(id);
								if (format === "svg")
									throw new Error("SVG images cannot be edited.");
								return "data:image/" + format + ";base64," + data;
							}),
						);
					}
					if (args.num_last_images_to_include != null) {
						const durable = sessionHarness.value?.durable;
						const conversation = durable
							? await durable.conversation(api.conversationId, context)
							: undefined;
						if (!conversation) {
							throw new Error(
								"Recent image selection requires an active conversation context reader.",
							);
						}
						const view = await conversation.context(context);
						recentImages = recentConversationImageUrls(
							view.messages,
							args.num_last_images_to_include,
						);
						if (recentImages.length !== args.num_last_images_to_include) {
							throw new Error(
								`Requested the last ${args.num_last_images_to_include} conversation images, but only ${recentImages.length} were available.`,
							);
						}
					}

					const apiSettings: ImagegenApiSettings = {
						model: use.model.value,
						quality: use.quality.value,
						complexity: use.complexity.value,
					};
					const codexModel = use.codexModel.value.trim() || IMAGE_MODEL;
					const imageArgs: ImagegenArgs = {
						prompt: args.prompt,
						...(args.output_format !== undefined
							? { output_format: args.output_format }
							: {}),
						...(args.size !== undefined ? { size: args.size } : {}),
						...(args.gif !== undefined ? { gif: args.gif } : {}),
						...(args.transparent_background !== undefined
							? { transparent_background: args.transparent_background }
							: {}),
						...(args.referenced_image_paths !== undefined
							? { referenced_image_paths: args.referenced_image_paths }
							: {}),
						...(args.num_last_images_to_include !== undefined
							? { num_last_images_to_include: args.num_last_images_to_include }
							: {}),
					};

					const request = openai
						? await buildOpenAIImageRequest(
								imageArgs,
								recentImages,
								env,
								context,
								apiSettings,
							)
						: await buildCodexImageRequest(
								imageArgs,
								recentImages,
								env,
								context,
								codexModel,
							);

					let endpoint: string;
					let cookieStore: ChatGptCloudflareCookieStore | undefined;
					const headers = new Headers();
					headers.set("content-type", "application/json");
					headers.set("accept", "application/json");

					if (openai) {
						const target = pickOpenAIProvider(heldProviders, callingProviderId);
						if (!target) {
							throw new Error(
								"OpenAI API credentials unavailable. Connect an OpenAI API key provider in Settings, or switch Imagegen access to Codex OAuth. No Codex request sent.",
							);
						}
						const auth = await authorizeProvider(target, context);
						const apiKey = auth.auth.apiKey ?? extractBearer(auth.auth.headers);
						if (!apiKey) {
							throw new Error(
								"OpenAI Images requires an API key, not a ChatGPT subscription. No Codex request sent.",
							);
						}
						if (!isCanonicalOpenAIUrl(auth.auth.baseUrl)) {
							throw new Error(
								"OpenAI API access requires the canonical https://api.openai.com/v1 endpoint. No Codex request sent.",
							);
						}
						headers.set("authorization", `Bearer ${apiKey}`);
						copyCleanHeaders(headers, auth.auth.headers);
						endpoint = `${OPENAI_API_BASE_URL}/images/${request.operation}`;
					} else {
						const target = pickCodexProvider(heldProviders, callingProviderId);
						if (!target) {
							throw new Error(
								"Codex-compatible OAuth provider unavailable. Connect OpenAI Codex or Howaboua Codex in Settings, or switch Imagegen access to OpenAI API. No OpenAI API request sent.",
							);
						}
						const auth = await authorizeProvider(target, context);
						const token = auth.auth.apiKey ?? extractBearer(auth.auth.headers);
						if (!token) {
							throw new Error(
								"Codex OAuth token unavailable. Ask the user to check their Codex sign-in in Settings.",
							);
						}
						const accountId =
							headerValue(auth.auth.headers, "chatgpt-account-id") ??
							extractAccountId(token);
						const baseUrl = resolveCodexBaseUrl(auth.auth.baseUrl);
						const key = JSON.stringify([target.thing, accountId, baseUrl]);
						cookieStore =
							cookies.get(key) ?? new ChatGptCloudflareCookieStore();
						cookies.set(key, cookieStore);
						headers.set("authorization", `Bearer ${token}`);
						headers.set("chatgpt-account-id", accountId);
						headers.set("originator", CODEX_TOOL_ORIGINATOR);
						headers.set("user-agent", codexUserAgent());
						headers.set("version", "0.0.0");
						headers.set("x-codex-image-turn-id", api.callId);
						copyCleanHeaders(headers, auth.auth.headers);
						endpoint = `${baseUrl}/images/${request.operation}`;
					}

					let response: Awaited<ReturnType<typeof fetchImagegen>>;
					try {
						response = await fetchImagegen(endpoint, {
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

					if (response.status < 200 || response.status >= 300) {
						const challenge =
							response.headers.get("cf-mitigated")?.toLowerCase() ===
								"challenge" ||
							(response.headers.get("server")?.toLowerCase() === "cloudflare" &&
								response.text.trimStart().startsWith("<html"));
						if (
							response.status === 403 &&
							(challenge || response.text.toLowerCase().includes("cloudflare"))
						) {
							throw new Error(
								"Image generation failed: HTTP 403 Cloudflare challenge. Try again later.",
							);
						}
						if (
							response.status === 401 ||
							(response.status === 403 &&
								/auth|token|credential|access_enforcement|oauth/i.test(
									response.text,
								))
						) {
							throw new Error(
								openai
									? `OpenAI API access rejected (HTTP ${response.status}). Check OpenAI credentials and image model access. No Codex request sent.`
									: `Codex image generation access rejected (HTTP ${response.status}). Check Codex OAuth sign-in in Settings.`,
							);
						}
						throw new Error(
							`Image generation failed: HTTP ${response.status}${openai ? apiErrorMessage(response.text) : ""}`,
						);
					}

					let rawUsage: JsonValue | undefined;
					let metered: Usage | undefined;
					try {
						const parsed = parseImageResponse(response.text);
						metered = imagegenUsage(
							parsed,
							openai ? request.body.model : undefined,
						);
						if (parsed && typeof parsed === "object" && "usage" in parsed) {
							rawUsage = (parsed as { usage: JsonValue }).usage;
						}
						const saved = await saveGeneratedImages(
							requireImageData(parsed, rawUsage),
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
						if (rawUsage === undefined && metered === undefined) {
							throw new Error(message, { cause: error });
						}
						return {
							isError: true,
							output: [{ type: "text" as const, text: message }],
							...(rawUsage !== undefined
								? { details: { usage: rawUsage } as JsonValue }
								: {}),
							...(metered ? { usage: metered } : {}),
						};
					}
				},
			});

			return {
				description:
					"Generate and edit images via Codex OAuth or the OpenAI Images API.",
				tools: [tool],
				again,
			};
		});
	});
});
