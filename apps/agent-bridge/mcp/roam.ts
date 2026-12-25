import { toolsFor } from "../roam/tools.ts";
import {
	authenticatedPost,
	type Fields,
	type PluginEnv,
	relayFields,
} from "./relay.ts";

/** What this owner's agent can do in Roam, when it has a seat there. */
export const roamTools = (env: PluginEnv) =>
	env.DOT_ROAM_URL && env.DOT_ROAM_TOKEN
		? // The key names the guest already.
			toolsFor([""]).map((tool) => ({
				path: "call",
				roam: true,
				failure: tool.annotations.readOnlyHint
					? "Roam unavailable."
					: "Unconfirmed. Read first",
				tool,
			}))
		: [];

export async function callRoam(env: PluginEnv, tool: string, args: Fields) {
	const reply = relayFields(
		await authenticatedPost(env.DOT_ROAM_URL, env.DOT_ROAM_TOKEN, "call", {
			tool,
			args,
		}),
	);
	const failed = typeof reply.text !== "string";
	return {
		text: String(failed ? reply.error : reply.text),
		isError: failed,
	};
}
