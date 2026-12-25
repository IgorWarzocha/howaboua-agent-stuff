// Who a chat's own agent is there. Other plugins say so, and nobody needs them installed.
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { guestsPlugin } from "./plugin.ts";

export type ChatAgent = {
	/** What people call it. Saying it calls the agent, as @Pi does. */
	readonly name: string;
	/** Whether an entry brings in words from somewhere else, such as Discord. The answer goes back there. */
	readonly outside?: (entry: EntryRecord) => boolean;
};
type Present = () => ChatAgent | undefined;

/** Contribute to it on the session worker. The first one that has somebody wins. */
export const ChatAgents = guestsPlugin.registry<Present, Present>("agents", {
	version: 1,
});
