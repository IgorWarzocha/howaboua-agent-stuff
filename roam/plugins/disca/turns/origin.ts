import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	LiveDoc,
	type SubmissionRecord,
	type TaskId,
	type ToolExecutionApi,
	ToolTask,
	type ToolTaskInput,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { discordContinueRequestId } from "./requests.ts";

// PCC and Roam run several calls in one cell. A call from a cell still belongs to the turn that opened it.
// `wait` is left out: a cell that outlives its call may finish in somebody else's turn.
const cells = new Set(["exec", "codemode"]);

/** The Discord request behind a run. Exactly one: people in Roam may join a turn, another Discord wake may not. */
async function discordRequest(tx: Tx, id: ConversationId) {
	return (await runOrigin(tx, id))?.requestId;
}

async function runOrigin(tx: Tx, id: ConversationId) {
	const requests: string[] = [];
	// Only a nonempty run made entirely of live Roam inputs may send without Discord scope.
	const inputs = (await tx.doc(LiveDoc, id)).run?.inputs;
	if (!inputs?.length) return;
	let roam = true;
	for (const input of inputs) {
		const source = await tx.submission(input);
		const request = placedRequest(source, id);
		if (request !== undefined) requests.push(request);
		else if (
			source?.type !== "input" ||
			source.status !== "placed" ||
			source.conversationId !== id
		)
			roam = false;
	}
	if (requests.length === 1) return { requestId: requests[0]! };
	if (!requests.length && roam) return { requestId: undefined };
}

function placedRequest(
	source: SubmissionRecord | undefined,
	id: ConversationId,
) {
	if (
		source?.type !== "continue" ||
		source.status !== "placed" ||
		source.conversationId !== id
	)
		return;
	return discordContinueRequestId(source.requestId);
}

/** The Discord turn this tool call belongs to. None for a detached cell, a wait or a turn that began in Roam. */
export function requestIdForCurrentTool(
	api: ToolExecutionApi,
	context: Context,
): Promise<string | undefined> {
	return currentToolOrigin(api, context).then((origin) => origin?.requestId);
}

export function currentToolOrigin(api: ToolExecutionApi, context: Context) {
	return api.commit(async (tx) => {
		const { tools } = await tx.doc(LiveDoc, api.conversationId);
		let task = await tx.task(api.taskId);
		let nested = false;
		while (
			task?.kind === ToolTask.definition.name &&
			task.conversationId === api.conversationId
		) {
			const input = task.input as ToolTaskInput;
			if (input.kind === "model") {
				const slot = tools?.find((item) => item.taskId === task?.id);
				if (slot?.status !== "running" || (nested && !cells.has(slot.name)))
					return;
				return runOrigin(tx, api.conversationId);
			}
			nested = true;
			task = await tx.task(input.parent);
		}
	}, context);
}

/** The answer whose tool call this is, through any cells between them. */
async function askingAnswer(tx: Tx, taskId: TaskId) {
	let task = await tx.task(taskId);
	while (task?.kind === ToolTask.definition.name) {
		const input = task.input as ToolTaskInput;
		if (input.kind === "model") return input.assistant;
		task = await tx.task(input.parent);
	}
}

/**
 * Where the running turn starts, the way `onRunEnd` names it. A turn Discord started has no first entry until its first tools ran,
 * and then it is the answer that called them.
 */
export async function runStart(tx: Tx, id: ConversationId, taskId: TaskId) {
	return (
		(await tx.doc(LiveDoc, id)).run?.first ?? (await askingAnswer(tx, taskId))
	);
}

export { discordRequest };
