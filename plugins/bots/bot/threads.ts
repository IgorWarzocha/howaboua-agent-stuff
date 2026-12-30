import {
	agentTool,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chord, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { ThreadLaunch } from "../threads.ts";

const make = agentTool(SessionWorkspace.name, "make");

// PCC invokes the same ToolTask inside a cell. The cell's own output is never evidence of a launch.
export function threadLaunches(isBot: (id: number) => boolean) {
	return hook(ToolTask, {
		async afterTool(call, result, api, context) {
			if (call.name !== make || result.isError || !isBot(api.conversationId))
				return;
			const made = result.structuredOutput;
			if (
				!made ||
				typeof made !== "object" ||
				!("session" in made) ||
				typeof made["session"] !== "string"
			)
				return;
			const session = made["session"] as SessionId;
			// A tracking failure must not turn a successful make into a retry.
			await chord(
				async (ctx) =>
					(await ctx.get(ThreadLaunch, {})).record({ session }, ctx),
				context,
			).catch((error) => reportError("bots", error));
		},
	});
}
