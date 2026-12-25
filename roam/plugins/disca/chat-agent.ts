// Tells Guests and Bots who lives in this chat. Shared tokens only: neither has to be installed.
import { plugin } from "@earendil-works/pi-roam/v1";
import { type EntryRecord, UserEntry } from "@earendil-works/pi-roam/v1/worker";

type ChatAgent = {
	readonly name: string;
	readonly outside: (entry: EntryRecord) => boolean;
};
type Present = () => ChatAgent | undefined;

const agentsOf = (name: string) =>
	plugin(name).registry<Present, Present>("agents", { version: 1 });
export const chatAgents = [
	{ id: "guests", registry: agentsOf("howaboua.guests") },
	{ id: "bots", registry: agentsOf("howaboua.bots") },
];

/** A message from Discord. What the agent says to it is for Discord, not for whoever reads along here. */
export const fromDiscord = (entry: EntryRecord) =>
	entry.kind === UserEntry.kind &&
	!!(entry.data as { channelId?: string } | undefined)?.channelId;
