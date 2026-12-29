import { createHash } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type KindName,
	type Reference,
	type TableItem,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	builtInKindOf,
	type ModelId,
	type ModelProvider,
	type SessionModels,
} from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	cleanupSessionResources,
	type Conversation,
	createModels,
	type Model,
	recordUsage,
} from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import { voiceHistory } from "./conversation.ts";
import type { VoiceSettings } from "./settings.ts";
import { VOICE_CONTEXT_SYSTEM_PROMPT } from "./shared/context-summary.ts";

import { DEFAULT_OPENAI_CONTEXT_MODEL } from "./shared/settings.ts";

type Held = InterfaceHeld<typeof ModelProvider>;
type SummaryRequest = {
	models: Reference<typeof SessionModels>;
	providers: readonly Held[];
	code: ReadonlyMap<KindName, TableItem<ModelProviderRequests>>;
	target: Conversation;
	settings: VoiceSettings;
	ctx: Context;
	signal: AbortSignal;
};

const summaries = new WeakMap<Held["ref"], Map<string, string>>();
const unavailable =
	"Voice context model unavailable. Choose another text model or turn context off in Live Voice settings.";

function canUse(held: Held) {
	return (
		held.granted.has("use") &&
		held.ref.state.value.kind === "live" &&
		held.ref.info.value.status === "signedIn" &&
		withTicks(held.ref, "use")
	);
}

async function selectModel({
	providers,
	settings,
	target,
	ctx,
}: SummaryRequest) {
	const choice = settings.context.model;
	if (choice === "off") return;
	const selected =
		choice === "current" ? (await target.agent(ctx)).model : choice;
	if (
		choice === "current" &&
		settings.provider === "openai" &&
		settings.openai.model !== "api-live-1.1"
	) {
		const codex = providers.filter(
			(item) =>
				canUse(item) &&
				item.ref.info.value.providerType ===
					DEFAULT_OPENAI_CONTEXT_MODEL.provider &&
				item.ref.info.value.method === "oauth",
		);
		const held =
			codex.find((item) => item.thing === selected?.provider) ?? codex.at(-1);
		if (held)
			return { held, modelId: DEFAULT_OPENAI_CONTEXT_MODEL.modelId as ModelId };
		return;
	}
	const held = providers.find((item) => item.thing === selected?.provider);
	if (selected && held && canUse(held))
		return { held, modelId: selected.modelId as ModelId };
}

async function offeredModel(
	{ models, ctx }: SummaryRequest,
	held: Held,
	model: ModelId,
) {
	await until(models.complete, (complete) => complete, ctx);
	const catalog = withTicks(models, "worker");
	if (!catalog) throw new Error(unavailable);
	// SessionModels returns the account's pi-ai definition as JSON, including non-chat models.
	const definition = await catalog.definition(
		{ provider: held.thing, model },
		ctx,
	);
	if (!isTextModel(definition) || definition.id !== model)
		throw new Error(unavailable);
	return definition;
}

function isTextModel(value: unknown): value is Model<Api> {
	return (
		!!value &&
		typeof value === "object" &&
		"id" in value &&
		typeof value.id === "string" &&
		"reasoning" in value &&
		typeof value.reasoning === "boolean" &&
		(!("type" in value) || value.type === "chat") &&
		"input" in value &&
		Array.isArray(value.input) &&
		value.input.includes("text") &&
		"api" in value &&
		typeof value.api === "string" &&
		"baseUrl" in value &&
		typeof value.baseUrl === "string" &&
		"maxTokens" in value &&
		typeof value.maxTokens === "number"
	);
}

async function authorizeSummary(held: Held, { ctx, signal }: SummaryRequest) {
	signal.throwIfAborted();
	const use = canUse(held);
	if (!use) throw new Error(unavailable);
	const { auth, env, source } = await use.authorize({}, ctx);
	signal.throwIfAborted();
	if (!canUse(held)) throw new Error(unavailable);
	return {
		auth: {
			...(auth.apiKey !== undefined && { apiKey: auth.apiKey }),
			...(auth.headers && { headers: auth.headers }),
			...(auth.baseUrl && { baseUrl: auth.baseUrl }),
		},
		...(env && { env }),
		...(source && { source }),
	};
}

async function complete(
	request: SummaryRequest,
	held: Held,
	modelId: ModelId,
	text: string,
) {
	const { code, signal, settings, target } = request;
	const provider = await code.get(held.kind)?.value.load();
	signal.throwIfAborted();
	if (!provider) throw new Error(unavailable);
	const definition = await offeredModel(request, held, modelId);
	// The public catalog does not expose account revisions. Use the stock route for built-ins
	// and let authorize({}) refuse configured accounts. Never bind a key to a stale override.
	const model =
		held.kind === builtInKindOf(provider.id)?.name
			? provider.getModels().find((item) => item.id === modelId)
			: definition;
	if (!model?.input.includes("text")) throw new Error(unavailable);
	const models = createModels();
	models.setProvider({
		...provider,
		auth: {
			apiKey: {
				name: provider.name,
				resolve: () => authorizeSummary(held, request),
			},
		},
	});
	const sessionId = uuidv7();
	const { reasoning } = settings.context;
	try {
		const message = await models.completeSimple(
			{ ...model, provider: provider.id },
			{
				systemPrompt: VOICE_CONTEXT_SYSTEM_PROMPT,
				messages: [
					{
						role: "user",
						content: [{ type: "text", text }],
						timestamp: Date.now(),
					},
				],
			},
			{
				sessionId,
				signal,
				maxTokens: model.maxTokens,
				cacheRetention: "none",
				...(model.reasoning && reasoning !== "off" ? { reasoning } : {}),
			},
		);
		// Spent whether or not the answer is usable.
		await target.commit(
			(tx) =>
				recordUsage(
					tx,
					target.id,
					"models",
					held.thing + "/" + modelId,
					message.usage,
				),
			BACKGROUND_CONTEXT,
		);
		if (message.stopReason !== "stop" && message.stopReason !== "length")
			throw new Error(unavailable);
		return message.content
			.filter((part) => part.type === "text")
			.map((part) => part.text)
			.join("\n")
			.trim();
	} finally {
		cleanupSessionResources(sessionId);
	}
}

export async function summarizeVoiceContext(
	request: SummaryRequest,
): Promise<string> {
	const { settings, target, ctx, signal } = request;
	if (settings.context.model === "off") return "";
	signal.throwIfAborted();
	const history = await voiceHistory(target, ctx);
	signal.throwIfAborted();
	if (!history) return "";
	const selected = await selectModel(request);
	signal.throwIfAborted();
	if (!selected) throw new Error(unavailable);
	const { held, modelId } = selected;
	const text =
		settings.provider === "openai"
			? "## Conversation History\n\n" +
				history +
				"\n\nCreate the voice continuity summary now."
			: history;
	const key = JSON.stringify([
		target.id,
		modelId,
		settings.context.reasoning,
		createHash("sha256").update(text).digest("hex"),
	]);
	const cache = summaries.get(held.ref) ?? new Map<string, string>();
	const cached = cache.get(key);
	if (cached) return cached;
	let summary: string;
	// A provider may not finish its stream immediately when the caller hangs up.
	const cancelled = Promise.withResolvers<never>();
	const abort = () => cancelled.reject(signal.reason);
	signal.addEventListener("abort", abort, { once: true });
	try {
		summary = await Promise.race([
			complete(request, held, modelId, text),
			cancelled.promise,
		]);
	} catch {
		signal.throwIfAborted();
		// Provider errors can contain request headers or history.
		throw new Error(unavailable);
	} finally {
		signal.removeEventListener("abort", abort);
	}
	signal.throwIfAborted();
	if (!canUse(held)) throw new Error(unavailable);
	if (!summary)
		throw new Error("Voice context model returned an empty summary.");
	cache.set(key, summary);
	summaries.set(held.ref, cache);
	const oldest = cache.keys().next();
	if (cache.size > 32 && !oldest.done) cache.delete(oldest.value);
	return summary;
}
