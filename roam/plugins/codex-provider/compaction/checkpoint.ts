import type { Context } from "@earendil-works/pi-roam/v1";
import {
	CompactionEntry,
	CompactionTask,
	type Conversation,
	type ConversationId,
	defineDocFamily,
	type Extension,
	GenerationTask,
	type HookApi,
	LiveDoc,
	hook,
	type Message,
	ProviderDoc,
	recordUsage,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import { inputText } from "../shared/codex-transport.js";
import { COMPACT_HEADER } from "./policy.ts";

type Window = Record<string, unknown>[];
type Stored = {
	provider: string;
	baseUrl: string;
	/** Responses input items as JSON. Empty until Codex answers. */
	window: string;
};

/** One per compaction, by the first entry it keeps. Forks and rewinds keep theirs. */
const Checkpoint = defineDocFamily<Stored, null>({
	kind: "howaboua.openai-responses.checkpoint",
	version: 1,
	family: true,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	checkpointWhen: () => true,
	initial: () => ({ provider: "", baseUrl: "", window: "" }),
});

// Durable wraps every summary in this before it reaches a model.
const SUMMARY_START =
	"The conversation history before this point was compacted into the following summary:";
const PLACEHOLDER = /\[OpenAI native compaction checkpoint (\d+)\]/;

function placeholder(key: string) {
	return `[OpenAI native compaction checkpoint ${key}]
Earlier messages are encrypted and only Codex can read them. If you need them, ask the user to switch back to a Codex model.`;
}

export const isSummary = (text: string) =>
	text.trimStart().startsWith(SUMMARY_START);

/** What the hook asks of the provider, which alone holds the sign-in and settings. */
export type CompactionJob = {
	required: boolean;
	result?:
		| { method: "pi" }
		| { method: "v2" | "both"; window: Window; usage: Usage };
	/** Swaps an earlier checkpoint back in. */
	restore: (payload: unknown) => unknown;
};

function withWindow(payload: unknown, index: number, window: Window) {
	const body = payload as { input: unknown[] };
	return { ...body, input: body.input.toSpliced(index, 1, ...window) };
}

function summaryIndex(payload: unknown) {
	if (!payload || typeof payload !== "object" || !("input" in payload))
		return -1;
	const { input } = payload;
	return Array.isArray(input)
		? input.findIndex((item) => isSummary(inputText(item)))
		: -1;
}

export function codexCheckpoints(options: {
	isCodex: (provider: string) => boolean;
	conversation: (
		id: ConversationId,
		ctx: Context,
	) => Promise<Conversation | undefined>;
}) {
	const jobs = new Map<string, CompactionJob>();
	/** Checkpoints Roam's own summary must read, by provider session. */
	const readable = new Map<string, Window>();

	/** The checkpoint behind the summary `text`, whichever way it was stored. */
	async function find(
		text: string,
		api: Pick<HookApi, "snapshot" | "conversationId">,
		ctx: Context,
	) {
		let key = PLACEHOLDER.exec(text)?.[1];
		const encrypted = key !== undefined;
		if (!key) {
			const conversation = await options.conversation(api.conversationId, ctx);
			const marker = await conversation?.commit(
				(tx) => tx.latestHeadMarker(api.conversationId),
				ctx,
			);
			const [message] = marker?.model ?? [];
			// A compaction can land while a request over the older context is prepared.
			if (
				marker?.kind !== CompactionEntry.kind ||
				message?.role !== "user" ||
				messageText(message) !== text
			)
				return;
			key = String(marker.head);
		}
		const stored = await api.snapshot(Checkpoint, api.conversationId, key, ctx);
		if (!stored?.window && !encrypted) return;
		return {
			encrypted,
			provider: stored?.provider,
			baseUrl: stored?.baseUrl,
			window: stored?.window
				? (JSON.parse(stored.window) as Window)
				: undefined,
		};
	}

	const extension: NonNullable<Extension["hooks"]> = [
		hook(GenerationTask, {
			async beforeProviderRequest({ model, payload }, api, ctx) {
				if (model.api !== "openai-codex-responses") return;
				const index = summaryIndex(payload);
				if (index < 0) return;
				const { input } = payload as { input: unknown[] };
				const found = await find(inputText(input[index]), api, ctx);
				if (
					!found?.window ||
					found.provider !== model.provider ||
					found.baseUrl !== model.baseUrl
				)
					return;
				return { payload: withWindow(payload, index, found.window) };
			},
		}),
		hook(CompactionTask, {
			async beforeCompact(compaction, api, ctx) {
				const agent = await api.agent(ctx);
				// Notes and other plugins decide first, whichever loaded first.
				const own = agent.extensions.findIndex(({ hooks }) =>
					hooks?.some((entry) => extension.includes(entry)),
				);
				for (const { hooks } of agent.extensions.slice(own + 1))
					for (const { task, handlers } of hooks ?? []) {
						if (task !== CompactionTask.definition.name) continue;
						const decision = await (
							handlers as Parameters<typeof hook<typeof CompactionTask>>[1]
						).beforeCompact?.(compaction, api, ctx);
						if (decision) return decision;
					}
				const { model: ref } = agent;
				const model = ref && api.models.getModel(ref.provider, ref.modelId);
				const summary = compaction.messages.find(
					(message) =>
						message.role === "user" && isSummary(messageText(message)),
				);
				const previous =
					summary && (await find(messageText(summary), api, ctx));
				const sessionId = (
					await api.snapshot(ProviderDoc, api.conversationId, ctx)
				)?.sessionId;
				const codex =
					model &&
					sessionId &&
					model.api === "openai-codex-responses" &&
					options.isCodex(model.provider);
				const window =
					previous?.provider === model?.provider &&
					previous?.baseUrl === model?.baseUrl
						? previous?.window
						: undefined;
				// Summarizing the placeholder would lose everything behind it.
				if (previous?.encrypted && !(codex && window))
					return { kind: "decline" };
				if (!codex) return;
				readable.delete(sessionId);
				if (window && previous?.encrypted) {
					readable.set(sessionId, window);
					if (readable.size > 64)
						readable.delete(readable.keys().next().value!);
				}
				const id = crypto.randomUUID();
				// Threshold jobs can run in the background or block a generation.
				// Match this task, not another compaction in the same conversation.
				const required =
					compaction.reason === "manual" ||
					compaction.reason === "overflow" ||
					(
						await api.snapshot(LiveDoc, api.conversationId, ctx)
					)?.compactions?.some(
						(status) => status.taskId === api.taskId && status.blocking,
					) === true;
				const job: CompactionJob = {
					required,
					restore: (payload) => {
						const index = window ? summaryIndex(payload) : -1;
						return window && index >= 0
							? withWindow(payload, index, window)
							: payload;
					},
				};
				jobs.set(id, job);
				let failure: string | undefined;
				try {
					const message = await api.models.completeSimple(
						model,
						{ messages: compaction.messages as Message[] },
						{
							sessionId,
							headers: { [COMPACT_HEADER]: id },
							...(ctx.abortSignal ? { signal: ctx.abortSignal } : {}),
							...(agent.thinkingLevel === "off"
								? {}
								: { reasoning: agent.thinkingLevel }),
						},
					);
					if (message.stopReason !== "stop") failure = message.errorMessage;
				} finally {
					jobs.delete(id);
				}
				ctx.abortSignal?.throwIfAborted();
				const { result } = job;
				if (!result) {
					// Roam's readable summary still runs, with any earlier checkpoint.
					console.error("Codex compaction failed", failure);
					return;
				}
				if (result.method === "pi") return;
				const conversation = await options.conversation(
					api.conversationId,
					ctx,
				);
				if (!conversation) return;
				const key = String(compaction.firstKept);
				await conversation.commit(async (tx) => {
					const doc = await tx.doc(Checkpoint, api.conversationId, key, null);
					doc.provider = model.provider;
					doc.baseUrl = model.baseUrl;
					doc.window = JSON.stringify(result.window);
					await recordUsage(
						tx,
						api.conversationId,
						"models",
						`${model.provider}/${model.id}`,
						result.usage,
					);
				}, ctx);
				// Both: Roam writes the readable summary, and Codex gets the checkpoint.
				return result.method === "both"
					? undefined
					: { kind: "summary", summary: placeholder(key) };
			},
		}),
	];

	return {
		hooks: extension,
		job: (id: string) => jobs.get(id),
		/** Lets Roam's summary of an encrypted checkpoint read what is behind it. */
		readable(payload: unknown, sessionId: string | undefined) {
			if (!payload || typeof payload !== "object" || !("input" in payload))
				return payload;
			const { input } = payload;
			if (!Array.isArray(input)) return payload;
			const index = input.findIndex((item) => {
				const text = inputText(item);
				return text.startsWith("<conversation>") && PLACEHOLDER.test(text);
			});
			if (index < 0) return payload;
			const window = sessionId && readable.get(sessionId);
			if (!window)
				throw new Error(
					"The encrypted checkpoint is not loaded. Compact again to keep it.",
				);
			return { ...payload, input: input.toSpliced(index, 0, ...window) };
		},
	};
}

function messageText({ content }: Message) {
	return typeof content === "string"
		? content
		: content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
}
