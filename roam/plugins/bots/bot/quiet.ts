// Ends a turn without an answer. An answer marks the chat as unread for everybody, also when it only says "nothing".
import { described, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	type AfterToolsDecision,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { botsPlugin } from "../plugin.ts";
import { QUIET_NOTE, STAY_QUIET, TELL_FIRST } from "../tool-copy.ts";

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
export function quietTurns() {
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
		async execute({ note }) {
			if (untold) throw new Error(TELL_FIRST);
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
