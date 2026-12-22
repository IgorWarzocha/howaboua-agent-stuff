import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import {
	CompactionTask,
	type Conversation,
	type ConversationId,
	type EntryId,
	GenerationTask,
	hook,
	LiveDoc,
	type Models,
	ProviderDoc,
	recordUsage,
} from "@earendil-works/pi-roam/v1/worker";
import { holdCodexRequest } from "../shared/codex-transport.js";
import { type KeepalivePlan, REFRESH_HEADER } from "./plan.ts";

type Idle = {
	conversation: Conversation;
	sessionId: string;
	boundary: EntryId | undefined;
	plan: KeepalivePlan;
	until: number;
	models: () => Models;
	controller: AbortController;
	timer?: ReturnType<typeof setTimeout>;
};

/** Notes and markers saved for people don't change what the model sees. */
async function newestModelEntry(conversation: Conversation, ctx: Context) {
	let page = await conversation.entries({}, 32, undefined, ctx);
	for (;;) {
		const entry = page.items.find((item) => item.model?.length);
		if (entry) return entry.id;
		if (!page.next) return undefined;
		page = await conversation.entries({}, 32, page.next, ctx);
	}
}

/** Refreshes the main conversation's prompt cache while it waits for a person. */
export function cacheKeepalive(options: {
	main: () => ConversationId | undefined;
	conversation: (
		id: ConversationId,
		ctx: Context,
	) => Promise<Conversation | undefined>;
	plan: (sessionId: string) => KeepalivePlan | undefined;
	busy: (delta: number) => void;
}) {
	let idle: Idle | undefined;
	function cancel() {
		if (!idle) return;
		clearTimeout(idle.timer);
		idle.controller.abort();
		idle = undefined;
		options.busy(-1);
	}
	function schedule(run: Idle) {
		if (Date.now() + run.plan.intervalMs > run.until) {
			if (idle === run) cancel();
			return;
		}
		run.timer = setTimeout(() => {
			refresh(run).catch((error: unknown) => {
				if (idle !== run) return;
				console.error("Codex cache keepalive failed", error);
				cancel();
			});
		}, run.plan.intervalMs);
	}
	async function refresh(run: Idle) {
		const ctx = BACKGROUND_CONTEXT;
		const { conversation, sessionId, controller } = run;
		const agent = await conversation.agent(ctx);
		const model =
			agent.model &&
			run.models().getModel(agent.model.provider, agent.model.modelId);
		const live = await conversation.commit(
			(tx) => tx.doc(LiveDoc, conversation.id),
			ctx,
		);
		if (
			idle !== run ||
			!model ||
			live.run ||
			live.compactions?.length ||
			(await newestModelEntry(conversation, ctx)) !== run.boundary
		) {
			if (idle === run) cancel();
			return;
		}
		// Through Roam's models, so access, sign-in and settings are checked again.
		const message = await run.models().completeSimple(
			model,
			{ messages: [] },
			{
				sessionId,
				headers: { [REFRESH_HEADER]: "1" },
				maxRetries: 0,
				signal: controller.signal,
			},
		);
		if (message.usage.totalTokens > 0)
			await conversation.commit(
				(tx) =>
					recordUsage(
						tx,
						conversation.id,
						"models",
						`${model.provider}/${model.id}`,
						message.usage,
					),
				ctx,
			);
		if (idle !== run) return;
		if (message.stopReason === "error")
			throw new Error(message.errorMessage ?? "Codex refused the refresh");
		// Nothing was sent: the setting is off now, or another account signed in.
		if (!message.usage.totalTokens) cancel();
		else schedule(run);
	}
	return {
		cancel,
		hooks: [
			hook(GenerationTask, {
				beforeRequest(_request, api) {
					if (idle?.conversation.id === api.conversationId) cancel();
					return undefined;
				},
				async onRunEnd(end, api, ctx) {
					const id = api.conversationId;
					if (id !== options.main() || end.kind !== "answered") return;
					const sessionId = (await api.snapshot(ProviderDoc, id, ctx))
						?.sessionId;
					const plan = sessionId && options.plan(sessionId);
					if (!plan || !holdCodexRequest(sessionId)) return;
					const conversation = await options.conversation(id, ctx);
					if (!conversation) return;
					const boundary = await newestModelEntry(conversation, ctx);
					cancel();
					options.busy(1);
					idle = {
						conversation,
						sessionId,
						boundary,
						plan,
						until: Date.now() + plan.durationMs,
						models: () => api.models,
						controller: new AbortController(),
					};
					schedule(idle);
				},
			}),
			hook(CompactionTask, {
				beforeCompact(_compaction, api) {
					if (idle?.conversation.id === api.conversationId) cancel();
					return undefined;
				},
			}),
		],
	};
}
