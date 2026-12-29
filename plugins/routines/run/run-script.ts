// Runs one cell without a model. The call is written down as if the agent had made it, and Durable's own tool task
// runs it, so the tools, permissions and checks are those of any other call.
import {
	AssistantEntry,
	defineTask,
	type EntryId,
	type TaskId,
	ToolResultEntry,
	ToolTask,
	type ToolTaskResult,
} from "@earendil-works/pi-roam/v1/worker";
import { routinesPlugin } from "../plugin.ts";
import {
	type CellTool,
	cellSource,
	readRun,
	type ScriptRun,
} from "./script.ts";

type Input = {
	tool: CellTool;
	script: string;
	memory: string;
	event?: string;
};
type Checkpoint =
	| { phase: "call" }
	| { phase: "ran"; tool: TaskId<ToolTaskResult> };

const NO_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

// PCC throws this before starting a cell. Script output, even identical text, is not a refusal.
const PCC_SCOPE_ERROR =
	"You can’t run code on this model. The user can allow it under PCC model scope.";

export const RunScript = defineTask<Input, Checkpoint, ScriptRun>({
	name: routinesPlugin.id("run-script"),
	version: 1,
	initial: () => ({ phase: "call" }),
	phases: {
		async call({ input }, runtime, context) {
			const callId = `routine-${runtime.taskId}`;
			const code = cellSource(
				input.tool,
				input.script,
				input.memory,
				input.event,
			);
			await runtime.commit(async (tx) => {
				const { id }: { id: EntryId } = await tx.appendEntry(
					AssistantEntry,
					runtime.conversationId,
					{
						model: [
							{
								role: "assistant",
								content: [
									{
										type: "toolCall",
										id: callId,
										name: input.tool,
										arguments: { code },
									},
								],
								api: "routine",
								provider: "routine",
								model: "routine",
								usage: NO_USAGE,
								stopReason: "toolUse",
								timestamp: runtime.now(),
							},
						],
					},
				);
				const tool = await tx.createTask(
					ToolTask,
					{ kind: "model", assistant: id, callId },
					{ ownership: { kind: "task", taskId: runtime.taskId } },
				);
				return {
					status: "waiting",
					checkpoint: { phase: "ran", tool },
					on: [tool],
					policy: "allSettled",
				};
			}, context);
		},
		async ran({ state }, runtime, context) {
			const [outcome] = await runtime.outcomes(
				[state.checkpoint.tool],
				context,
			);
			const entry =
				outcome?.status === "completed" && outcome.result.kind !== "nested"
					? await runtime.entry(
							ToolResultEntry,
							outcome.result.entryId,
							context,
						)
					: undefined;
			const message = entry?.model?.[0];
			const refused =
				message?.role === "toolResult" &&
				message.toolName === "exec" &&
				message.isError &&
				message.details === undefined &&
				entry?.data.diagnostics.some(
					({ code, message }) =>
						code === "tool_error" && message === PCC_SCOPE_ERROR,
				);
			const run: ScriptRun = refused
				? {
						ending: {
							kind: "failed",
							error: PCC_SCOPE_ERROR,
							outOfScope: true,
						},
					}
				: message?.role === "toolResult"
					? readRun(
							message.content
								.flatMap((part) => (part.type === "text" ? [part.text] : []))
								.join("\n"),
							message.isError,
						)
					: readRun("The script was interrupted", true);
			await runtime.commit(
				() => ({
					status: "terminal",
					outcome: { status: "completed", result: run },
				}),
				context,
			);
		},
	},
	abort: (_task, runtime, context) =>
		runtime.commit(
			() => ({
				status: "terminal",
				outcome: { status: "aborted", reason: "cancelled" },
			}),
			context,
		),
});
