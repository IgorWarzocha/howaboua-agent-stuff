import {
	agentTool,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chord, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { ThreadLaunch } from "../threads.ts";

const make = agentTool(SessionWorkspace.name, "make");

const send = "pi__agent_to_agent__messages__send";

// PCC invokes the same ToolTask inside a cell. The cell's own output is never evidence of a launch.
export function threadWork(isBot: (id: number) => boolean) {
	return hook(ToolTask, {
		async afterTool(call, result, api, context) {
			if (result.isError || !isBot(api.conversationId)) return;
			const output = result.structuredOutput;
			if (!output || typeof output !== "object") return;
			// A reply spends a peer's grant; it isn't a new assignment.
			const target =
				call.name === make && "session" in output
					? output["session"]
					: call.name === send && "as" in output && output["as"] === "message"
						? call.arguments?.["session"]
						: undefined;
			if (typeof target !== "string") return;
			const session = target as SessionId;
			// Tracking must never turn a successful tool call into a retry.
			await chord(async (ctx) => {
				const work = await ctx.get(ThreadLaunch, {});
				return call.name === make
					? work.record({ session }, ctx)
					: work.assign({ session }, ctx);
			}, context).catch((error) => reportError("bots", error));
		},
	});
}
