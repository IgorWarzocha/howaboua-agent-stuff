import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { author } from "../author.ts";
import { type Outcome, type Routine, Runner } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { failed } from "../tool-copy.ts";

const MAX_REPORTS = 3;

/** One run on the session's worker. A second failure in a row reaches the agent, so a broken routine is never just quiet. */
export function runRoutine(
	routine: Routine,
	slot: string,
	failures: number,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<Outcome | "gone"> {
	return runtime.host.root(async (root) => {
		const { session, name } = routine;
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf(
			// A session is a workspace with the same id.
			{ workspaces: [session as unknown as WorkspaceId] },
			root,
		);
		if (!state) return "gone";
		if (state.archived)
			return { ending: "quiet", text: "Skipped: the session is archived" };
		const request = `routine:${routine.id}:${slot}`;
		const outcome = await attempt(routine, request, root);
		if (outcome.ending === "failed" && failures > 0) {
			const control = await root.get(SessionControl, { session });
			await control.send(
				{
					text: failed(name, outcome.text),
					author: author(name),
					requestId: `${request}:failed`,
					whenBusy: "followUp",
				},
				root,
			);
		}
		return outcome;
	}, ctx);
}

async function attempt(
	{ session, recent, ...routine }: Routine,
	request: string,
	root: RoamContext,
): Promise<Outcome> {
	const { conversation, inChat, memory, name, prompt, script, tool } = routine;
	try {
		const runner = await root.get(Runner, { session });
		return await runner.run(
			{
				name,
				script,
				memory,
				tool,
				conversation,
				prompt,
				inChat,
				reports: recent
					.filter(({ ending }) => ending === "post")
					.slice(0, MAX_REPORTS)
					.map(({ text }) => text),
				request,
			},
			root,
		);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		return {
			ending: "failed",
			text: error instanceof Error ? error.message : String(error),
		};
	}
}
