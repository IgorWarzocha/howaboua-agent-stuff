import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	reportError,
	type Static,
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
	GenerationTask,
	hook,
	recordUsage,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type SuggestionModel,
	SuggestionSession,
	SuggestionsKind,
} from "./contract.ts";
import { writeDraft } from "./draft.ts";
import { suggestionsPlugin } from "./plugin.ts";

const DRAFT_MS = 30_000;

interface Settings {
	readonly model: Static<typeof SuggestionModel>;
	readonly instructions: string;
}

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	/** Who shows a conversation's draft. Nobody there, nothing written. */
	const shown = new Map<ConversationKey, Set<(draft: string) => void>>();
	const writing = new Map<ConversationKey, AbortController>();
	const show = (conversation: ConversationKey, draft: string) => {
		for (const set of shown.get(conversation) ?? []) set(draft);
	};
	const clear = (conversation: ConversationKey) => {
		writing.get(conversation)?.abort();
		writing.delete(conversation);
		show(conversation, "");
	};

	contribute(host, suggestionsPlugin.id("harness"), (part) => {
		part.on(part.registry(SessionHarness), (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});

	const drafting = ({ instructions, model: chosen }: Settings) =>
		hook(GenerationTask, {
			beforeRequest: (_request, api) => {
				clear(conversationKey(api.conversationId));
			},
			onRunEnd: async (end, api, context) => {
				const { conversationId, models } = api;
				const key = conversationKey(conversationId);
				clear(key);
				const harness = open;
				if (
					end.kind !== "answered" ||
					end.reason !== "answer" ||
					!harness ||
					harness.closing ||
					!shown.has(key)
				)
					return;
				const chat = (await api.snapshot(AgentDoc, conversationId, context))
					?.model;
				const use =
					chosen ?? (chat && { provider: chat.provider, model: chat.modelId });
				const model = use && models.getModel(use.provider, use.model);
				if (!model) return;
				const stop = new AbortController();
				writing.set(key, stop);
				const signal = AbortSignal.any([
					stop.signal,
					AbortSignal.timeout(DRAFT_MS),
				]);
				const own = withAbortSignal(signal, BACKGROUND_CONTEXT);
				// The run ends without waiting for it.
				void (async () => {
					const conversation = await harness.durable.conversation(
						conversationId,
						own,
					);
					if (!conversation) return;
					const { contributions } = await conversation.context(own);
					const draft = await writeDraft(
						contributions.flat(),
						instructions,
						async (input) => {
							const reply = await models.completeSimple(model, input, {
								signal,
							});
							await conversation.commit(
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
							return reply;
						},
					);
					if (writing.get(key) === stop) show(key, draft);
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
		return {
			again: againWhen<unknown, unknown>(
				[use.enabled, use.model, use.instructions],
				(value) => value,
			),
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
