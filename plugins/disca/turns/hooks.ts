import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type EntryId,
	type Harness,
	hook,
	section,
	ToolTask,
	type ToolTaskInput,
} from "@earendil-works/pi-roam/v1/worker";
import { discordRequest } from "./origin.ts";
import { assistantText } from "./session.ts";

export type IntermediateTurn = {
	requestId: string;
	entryId: EntryId;
	text: string;
};

/** Why the agent was woken. Host directions for exactly this turn, never a message in the conversation. */
export const wakeSection = (
	harness: () => Harness | undefined,
	wake: (requestId: string) => string | undefined,
) =>
	section("disca-discord-wake", async ({ conversationId }, context) => {
		const requestId = await harness()?.commit(
			(tx) => discordRequest(tx, conversationId),
			context,
		);
		return (requestId !== undefined && wake(requestId)) || undefined;
	});

/** Text written before a tool call goes out while the tool runs. A failure waits for the final delivery. */
export const intermediateReplies = (
	harness: () => Harness | undefined,
	deliver: (
		turn: IntermediateTurn,
		signal: AbortSignal | undefined,
	) => Promise<void>,
	report: (message: string) => void,
) =>
	hook(ToolTask, {
		async beforeTool(call, api, context: Context) {
			if (call.parent) return;
			try {
				const turn = await harness()?.commit(async (tx) => {
					const input = (await tx.task(api.taskId))?.input as
						| ToolTaskInput
						| undefined;
					if (input?.kind !== "model") return;
					const entry = await tx.entry(input.assistant);
					const text = assistantText(entry);
					const requestId = text?.trim()
						? await discordRequest(tx, api.conversationId)
						: undefined;
					return entry && text && requestId !== undefined
						? { requestId, entryId: entry.id, text }
						: undefined;
				}, context);
				if (turn) await deliver(turn, context.abortSignal);
			} catch {
				if (!context.abortSignal?.aborted)
					report("Text before a tool call could not be delivered yet.");
			}
		},
	});
