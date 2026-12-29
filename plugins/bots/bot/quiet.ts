// Ends a turn without an answer. An answer marks the chat as unread for everybody, also when it only says "nothing".
import { described, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	type AfterToolsDecision,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
	InboxDoc,
	LiveDoc,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RestTime } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";
import type { persistentWaits } from "../shared/roam-waits/worker.ts";
import {
	CHECK_WAIT,
	MISSING_REST_NOTE,
	QUIET_NOTE,
	STAY_QUIET,
	TELL_FIRST,
} from "../tool-copy.ts";

/** Durable's own `terminate` only counts when every call of the round asks for it, and never from inside a cell. */
const endsTurn = defineTask<null, { phase: "done" }, AfterToolsDecision>({
	name: botsPlugin.id("ends-turn"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(
				() => ({
					status: "terminal",
					outcome: { status: "completed", result: { terminate: true } },
				}),
				context,
			),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(
			() => ({ status: "terminal", outcome: { status: "aborted" } }),
			context,
		),
});

/**
 * Remembered here and not read from the results: called from a cell, the result belongs to the cell. After a crash in
 * between the model simply goes on.
 */
export function quietTurns(waits: ReturnType<typeof persistentWaits>) {
	let kept: string | undefined;
	/** It finished something nobody knows about yet. */
	let untold = false;
	const tool: HarnessTool = defineTool({
		name: "stay_quiet",
		direct: true,
		scope: "main",
		description: STAY_QUIET,
		parameters: obj({ note: opt(described(str(), QUIET_NOTE)) }),
		structuredOutputSchema: str(),
		async execute({ note }, api, ctx) {
			if (untold) throw new Error(TELL_FIRST);
			const run = (await api.snapshot(LiveDoc, api.conversationId, ctx))?.run;
			const input = run?.inputs.at(-1);
			if (
				run?.first &&
				input &&
				waits(api.conversationId, run.first)?.takeInterruption(input) &&
				!(await api.snapshot(InboxDoc, api.conversationId, ctx))?.items.some(
					(item) => item.mode !== "followUp",
				)
			)
				throw new Error(CHECK_WAIT);
			if (!note?.trim() && input && run?.inputs.length === 1) {
				const resting = await api.commit(async (tx) => {
					const submission = await tx.submission(input);
					return (
						submission?.type === "input" &&
						submission.entry !== undefined &&
						(await tx.entry(submission.entry))?.kind === RestTime.kind
					);
				}, ctx);
				if (resting) throw new Error(MISSING_REST_NOTE);
			}
			kept = note ?? "";
			return {
				output: [{ type: "text", text: "Your turn ends here" }],
				structuredOutput: "Your turn ends here",
			};
		},
	});
	const hooks = (isMain: (conversation: number) => boolean) =>
		hook(GenerationTask, {
			beforeRequest(_request, api) {
				if (isMain(api.conversationId)) kept = undefined;
				return undefined;
			},
			onRunEnd(_end, api) {
				if (isMain(api.conversationId)) untold = false;
			},
			afterTools: (_assistant, _results, api) =>
				kept === undefined || !isMain(api.conversationId)
					? undefined
					: { tasks: [hookTask(endsTurn, null)] },
		});
	/** What the turn that just ended quietly left as a note. */
	const mustTell = () => {
		untold = true;
	};
	return { tool, hooks, task: endsTurn, note: () => kept, mustTell };
}
