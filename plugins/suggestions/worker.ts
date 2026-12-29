import {
	agentTool,
	BACKGROUND_CONTEXT,
	bool,
	contribute,
	defineFacet,
	obj,
	type Reference,
	reportError,
	SessionRequests,
	type Static,
	str,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	AgentDoc,
	cleanupSessionResources,
	GenerationTask,
	hook,
	type Message,
	ProviderDoc,
	recordUsage,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered as toolAnswered,
	defineTool,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type SuggestionModel,
	SuggestionSession,
	SuggestionsKind,
} from "./contract.ts";
import { suggestionsPlugin } from "./plugin.ts";
import { excerptRequest, type LastRequest, repeatRequest } from "./request.ts";
import { draftOf } from "./shared/draft.ts";
import { predictionSource } from "./shared/prediction-fork.ts";
import { cheapToRepeat, missedCache } from "./shared/replay.ts";
import {
	type SuggestionSuppressor,
	SuggestionSuppressors,
} from "./shared/roam-attention/attention.ts";

const DRAFT_MS = 30_000;

interface Settings {
	readonly model: Static<typeof SuggestionModel>;
	readonly instructions: string;
}

export default defineFacet((host, self) => {
	host.serve(SuggestionSuppressors, {
		compose: (table) => table.map(({ value }) => value),
	});
	let open: OpenHarness | undefined;
	let sessionRequests: Reference<typeof SessionRequests> | undefined;
	let getSuppressors: () => readonly SuggestionSuppressor[] = () => [];
	/** Who shows a conversation's draft. Nobody there, nothing written. */
	const shown = new Map<ConversationKey, Set<(draft: string) => void>>();
	const writing = new Map<ConversationKey, AbortController>();
	const sent = new Map<
		ConversationKey,
		{ messages: readonly Message[]; sourceTurnId?: string }
	>();
	const answered = new Map<ConversationKey, LastRequest>();
	/** Conversations whose repeated requests miss the cache. */
	const uncached = new Set<ConversationKey>();
	const show = (conversation: ConversationKey, draft: string) => {
		for (const set of shown.get(conversation) ?? []) set(draft);
	};
	const clear = (conversation: ConversationKey) => {
		writing.get(conversation)?.abort();
		writing.delete(conversation);
		answered.delete(conversation);
		show(conversation, "");
	};

	contribute(host, suggestionsPlugin.id("harness"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		sessionRequests = part.get(SessionRequests, {
			session: runtime.value.session,
		});
		const suppressors = part.registry(SuggestionSuppressors);
		getSuppressors = () => suppressors.value;
		part.on(part.registry(SessionHarness), (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});

	const drafting = ({ instructions, model: chosen }: Settings) =>
		hook(GenerationTask, {
			beforeRequest: ({ messages }, api) => {
				const key = conversationKey(api.conversationId);
				const sourceTurnId = answered.get(key)?.sourceTurnId;
				clear(key);
				if (shown.has(key))
					sent.set(key, { messages, ...(sourceTurnId && { sourceTurnId }) });
				else sent.delete(key);
			},
			beforeProviderRequest({ model, payload }, api) {
				if (model.api !== "openai-codex-responses") return;
				const pending = sent.get(conversationKey(api.conversationId));
				if (!pending) return;
				const source = predictionSource(
					payload,
					pending.sourceTurnId ?? uuidv7(),
				);
				if (!source) return;
				pending.sourceTurnId = source.turnId;
				return { payload: source.payload };
			},
			afterResponse: (answer, api) => {
				const key = conversationKey(api.conversationId);
				const pending = sent.get(key);
				sent.delete(key);
				if (pending) answered.set(key, { answer, ...pending });
			},
			onRunEnd: (end, api) => {
				const { conversationId, models } = api;
				const key = conversationKey(conversationId);
				const last = answered.get(key);
				clear(key);
				const harness = open;
				if (
					end.kind !== "answered" ||
					end.reason !== "answer" ||
					!last ||
					!harness ||
					harness.closing ||
					!shown.has(key)
				)
					return;
				const run = { first: end.first, last: end.last };
				if (getSuppressors().some((fn) => fn(key, run))) return;
				const stop = new AbortController();
				writing.set(key, stop);
				const signal = AbortSignal.any([
					stop.signal,
					AbortSignal.timeout(DRAFT_MS),
				]);
				const own = withAbortSignal(signal, BACKGROUND_CONTEXT);
				// The run ends without waiting for it.
				void (async () => {
					if (sessionRequests?.state.value.kind === "live") {
						const pending = await sessionRequests
							.page({ closed: false, limit: 1 }, own)
							.catch(() => undefined);
						if (pending && pending.rows.length > 0) return;
					}
					const chat = (await api.snapshot(AgentDoc, conversationId, own))
						?.model;
					const use =
						chosen ??
						(chat && { provider: chat.provider, model: chat.modelId });
					const model = use && models.getModel(use.provider, use.model);
					if (!model) return;
					const repeat =
						use.provider === chat?.provider &&
						use.model === chat.modelId &&
						use.model === last.answer.model &&
						!uncached.has(key) &&
						cheapToRepeat(last.answer.usage);
					const { messages, options } = repeat
						? repeatRequest(
								last,
								instructions,
								model,
								(await api.snapshot(ProviderDoc, conversationId, own))
									?.sessionId,
							)
						: excerptRequest(last, instructions);
					let reply;
					try {
						reply = await models.completeSimple(
							model,
							{ messages },
							{ ...options, signal },
						);
					} finally {
						if (options.transport === "websocket" && options.sessionId)
							cleanupSessionResources(options.sessionId);
					}
					if (repeat && missedCache(reply.usage)) uncached.add(key);
					await harness.durable.commit(
						(tx) =>
							recordUsage(
								tx,
								conversationId,
								"models",
								`${use.provider}/${use.model}`,
								reply.usage,
							),
						BACKGROUND_CONTEXT,
					);
					if (reply.stopReason === "error") throw new Error(reply.errorMessage);
					if (writing.get(key) === stop) show(key, draftOf(reply));
				})()
					.catch((error: unknown) => {
						if (!signal.aborted)
							reportError("suggestions: no draft", error, own);
					})
					.finally(() => {
						if (writing.get(key) === stop) writing.delete(key);
					});
			},
		});

	thingHarness(self, SuggestionsKind, (things) => {
		// The nearest applies alone.
		const use = withTicks(things.at(-1)?.ref, "use");
		if (!use) return {};
		const statusTool = defineTool({
			name: agentTool(SuggestionsKind.name, "status"),
			description:
				"Inspect the effective Suggestions settings (enabled, instructions, whether a custom model is configured) in this session (read-only).",
			parameters: obj({}),
			structuredOutputSchema: obj({
				enabled: bool(),
				instructions: str(),
				customModelConfigured: bool(),
			}),
			replay: "safe",
			async execute() {
				return toolAnswered({
					enabled: use.enabled.value,
					instructions: use.instructions.value,
					customModelConfigured: use.model.value !== null,
				});
			},
		});
		return {
			description: "Reply suggestion status",
			again: againWhen<unknown, unknown>(
				[use.enabled, use.model, use.instructions],
				(value) => value,
			),
			tools: [statusTool],
			...(use.enabled.value
				? {
						hooks: [
							drafting({
								model: use.model.value,
								instructions: use.instructions.value,
							}),
						],
					}
				: {}),
		};
	});

	host.serve(
		SuggestionSession,
		({ conversation }, _principal, _granted, object) => {
			const draft = object.writable("");
			const set = (text: string) => draft.set(text);
			object.open(
				async () => {
					const all = shown.get(conversation) ?? new Set();
					shown.set(conversation, all.add(set));
				},
				() => {
					const all = shown.get(conversation);
					all?.delete(set);
					if (all?.size === 0) shown.delete(conversation);
				},
			);
			return { draft: () => object.derive([draft], ([text]) => text) };
		},
		{ admit: admitBySessionAccess(SuggestionSession) },
	);
});
