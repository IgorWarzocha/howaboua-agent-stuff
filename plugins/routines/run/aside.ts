// The agent's own work for a routine, away from the chat: a fresh conversation each time, so neither fills the other.
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	conversationKey,
	type ConversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	AssistantEntry,
	type Conversation,
	type EntryId,
	UsageDoc,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import { ASIDE } from "../tool-copy.ts";

const NOTHING = "NOTHING";

type Work = {
	readonly name: string;
	readonly task: string;
	readonly reports: readonly string[];
	readonly request: string;
};

/** Does the work and answers with the report. An empty one means there was nothing to say. */
export async function workAside(
	open: OpenHarness,
	main: ConversationKey,
	{ name, task, reports, request }: Work,
	context: Context,
) {
	const { durable } = open;
	const agent = await durable.snapshot(AgentDoc, conversationId(main), context);
	const conversation = await durable.createConversation(
		{
			ownership: { kind: "ownerless" },
			agent: {
				...(agent?.model ? { model: { ...agent.model } } : {}),
				...(agent?.thinkingLevel ? { thinkingLevel: agent.thinkingLevel } : {}),
			},
		},
		context,
	);
	const id = await open.submit(
		conversationKey(conversation.id),
		{
			text: [
				task,
				...(reports.length
					? [`Your last reports, newest first:\n${reports.join("\n---\n")}`]
					: []),
				ASIDE,
			].join("\n\n"),
			requestId: request,
			whenBusy: "steer",
			author: author(name),
		},
		context,
	);
	const submission = await durable.submission(id, context);
	const settled = await submission?.wait(context);
	if (settled?.status !== "done" || !settled.answer)
		throw new Error(
			`The agent didn't finish: ${settled?.reason ?? "it was interrupted"}`,
		);
	const text = await answerText(conversation, settled.answer, context);
	const usage = await durable.snapshot(UsageDoc, conversation.id, context);
	const cost = usage?.models
		? Object.values(usage.models).reduce((sum, { cost }) => sum + cost.total, 0)
		: 0;
	return { text: text === NOTHING ? "" : text, cost };
}

async function answerText(
	conversation: Conversation,
	answer: EntryId,
	context: Context,
) {
	const { items } = await conversation.entries({}, 20, undefined, context);
	const message = items.find(
		(entry) => entry.id === answer && entry.kind === AssistantEntry.kind,
	)?.model?.[0];
	return message?.role === "assistant"
		? message.content
				.flatMap((part) => (part.type === "text" ? [part.text] : []))
				.join("")
				.trim()
		: "";
}
