// Shared token only, so bots work without the Guests plugin.
import { plugin } from "@earendil-works/pi-roam/v1";
import type { ChatAgent } from "./agent.ts";

type Present = () => ChatAgent | undefined;

/** Tells guests who lives in a chat, on its worker. */
export const GuestChatAgents = plugin("howaboua.guests").registry<
	Present,
	Present
>("agents", { version: 1 });
