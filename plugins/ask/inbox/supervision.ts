import {
	type Context,
	forbidden,
	invalid,
	type RequestId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type ConversationId,
	defineDoc,
	defineSignal,
	type TaskId,
	type ToolExecutionApi,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { askPlugin } from "../plugin.ts";
import {
	askAnswer,
	type AskInput,
	type askParameters,
	validateAnswer,
} from "./request.ts";

export type Supervisor = { main: ConversationId; agent: string };
export function supervisor(
	settings: SessionSettings | undefined,
	caller: ConversationId,
): Supervisor | undefined {
	if (!settings?.known || settings.ended) return;
	const main = conversationId(settings.main);
	if (caller === main) return;
	for (const [key, row] of settings.conversations) {
		if (conversationId(key) === caller && row.name && !row.archived)
			return { main, agent: row.name };
	}
}

type Question = {
	id: RequestId;
	agent: string;
	delivery: "wait" | "steer";
	input: AskInput;
	task: TaskId;
};
const Pending = defineDoc<{ questions: Question[] }>({
	kind: askPlugin.id("pending"),
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	initial: () => ({ questions: [] }),
});
export const SupervisorReply = defineSignal({
	name: askPlugin.id("reply"),
	version: 1,
	schema: askAnswer,
});

function notice({ agent, id, input, delivery }: Question) {
	const heading = delivery === "wait" ? "Blocked" : "Continuing work";
	const responses = input.prompts.map((p) =>
		p.choices.length
			? { selections: ["<exact label>"] }
			: { selections: [], other: "<answer>" },
	);
	const action = input.handoff
		? "Human handoff only."
		: "If authorized, reply through Ask with " +
			JSON.stringify({ reply: { id, responses } }) +
			". Otherwise leave in Inbox for the user.";
	return (
		heading +
		": " +
		JSON.stringify({ agent, id, prompts: input.prompts }) +
		"\n" +
		action +
		" If delayed, check Ask with {pending:true}."
	);
}

export async function notify(
	tx: Tx,
	main: Pick<Conversation, "admit">,
	question: Question,
) {
	const { questions } = await tx.doc(Pending);
	if (questions.some((q) => q.id === question.id)) return;
	await main.admit(tx, {
		...inputDraft(
			{ kind: "plugin", plugin: askPlugin.name, name: "Ask" },
			notice(question),
			[],
		),
		whenBusy: "steer",
		requestId: "ask:supervise:" + question.id,
	});
	questions.push(question);
}

export async function forget(tx: Tx, id: RequestId) {
	const { questions } = await tx.doc(Pending);
	const index = questions.findIndex((q) => q.id === id);
	if (index >= 0) questions.splice(index, 1);
}

export async function supervise(
	args: Static<typeof askParameters>,
	settings: SessionSettings | undefined,
	api: ToolExecutionApi,
	context: Context,
) {
	if (
		!settings?.known ||
		settings.ended ||
		conversationId(settings.main) !== api.conversationId
	)
		throw forbidden("Only the session's main agent can answer subagents.");
	const { reply } = args;
	if (Object.keys(args).length !== 1 || (!reply && !args.pending))
		throw invalid("args", "Use pending:true or reply alone.");
	return api.commit(async (tx) => {
		const { questions } = await tx.doc(Pending);
		if (!reply)
			return answered(
				questions.map(({ agent, id, delivery, input }) => ({
					agent,
					id,
					delivery,
					handoff: input.handoff,
					prompts: input.prompts.map((p) => ({
						...p,
						choices: p.choices.map((c) => ({ ...c })),
					})),
				})),
			);
		const question = questions.find((q) => q.id === reply.id);
		if (!question)
			throw invalid(
				"args",
				"No pending question with this id. Check with {pending:true}.",
			);
		if (question.input.handoff)
			throw forbidden("Only a person can confirm a handoff in Inbox.");
		validateAnswer(question.input, reply);
		// Only the raising task withdraws its Inbox request. A person's earlier settlement wins.
		const sent = await tx.signal(question.task, SupervisorReply, question.id, {
			responses: reply.responses,
		});
		if (sent !== "delivered")
			throw invalid("args", "Question no longer accepts a reply.");
		await forget(tx, question.id);
		return answered({ id: reply.id, queued: true });
	}, context);
}
