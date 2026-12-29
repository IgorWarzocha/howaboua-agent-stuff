import type { Context } from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	type Conversation,
	type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { RunScript } from "./run-script.ts";
import type { CellTool, ScriptRun } from "./script.ts";

type Job = {
	readonly script: string;
	readonly memory: string;
	readonly event?: string;
	/** From the last run. Absent: this is the first. */
	readonly tool?: CellTool;
	readonly conversation?: number;
};
type Ran = {
	readonly run: ScriptRun;
	readonly tool: CellTool;
	readonly conversation: number;
};

/** Runs a script in the routine's own conversation, with the tools, model and folder of the main one. */
export async function runInSession(
	open: OpenHarness,
	main: ConversationKey,
	job: Job,
	context: Context,
): Promise<Ran> {
	await open.ready(context);
	const own = await ownConversation(open, main, job.conversation, context);
	const has = new Set((await own.agent(context)).tools.map(({ name }) => name));
	// The two languages and tool names differ. Only a first trial can choose between them.
	if (job.tool && !has.has(job.tool))
		throw new Error(
			`This routine needs ${job.tool}. Restore it or adapt and save the script again.`,
		);
	const tool = job.tool ?? (has.has("exec") ? "exec" : "codemode");
	if (!has.has(tool))
		throw new Error("Routines need Code Mode in this session");
	const run = await runOnce(open, own, tool, job, context);
	if (run.ending.kind === "failed" && run.ending.outOfScope) {
		if (job.tool)
			throw new Error(
				`${run.ending.error} Restore the original model or adapt and save the script again.`,
			);
		if (has.has("codemode"))
			return {
				run: await runOnce(open, own, "codemode", job, context),
				tool: "codemode",
				conversation: own.id,
			};
	}
	return { run, tool, conversation: own.id };
}

async function ownConversation(
	{ durable }: OpenHarness,
	main: ConversationKey,
	known: number | undefined,
	context: Context,
): Promise<Conversation> {
	const agent = await durable.snapshot(AgentDoc, conversationId(main), context);
	const model = agent?.model ? { model: { ...agent.model } } : {};
	const found =
		known === undefined
			? undefined
			: await durable.conversation(known as ConversationId, context);
	if (!found)
		return durable.createConversation(
			{ ownership: { kind: "ownerless" }, agent: model },
			context,
		);
	if (agent?.model) await found.configure(model, context);
	return found;
}

async function runOnce(
	{ durable }: OpenHarness,
	conversation: Conversation,
	tool: CellTool,
	{ script, memory, event }: Job,
	context: Context,
): Promise<ScriptRun> {
	const id = await conversation.commit(
		(tx) =>
			tx.createTask(
				RunScript,
				{ tool, script, memory, ...(event === undefined ? {} : { event }) },
				{ ownership: { kind: "conversation" } },
			),
		context,
	);
	const { state } = await durable.waitForTask(id, context);
	return state.outcome.status === "completed"
		? state.outcome.result
		: { ending: { kind: "failed", error: "The run was interrupted" } };
}
