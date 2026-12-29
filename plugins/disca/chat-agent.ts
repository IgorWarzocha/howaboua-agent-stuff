// Tells Guests and Bots who lives in this chat. Shared tokens only: neither has to be installed.
import { type EntryRecord, UserEntry } from "@earendil-works/pi-roam/v1/worker";
import { NapInput } from "./naps/state.ts";
import {
	BotChatAgents,
	GuestChatAgents,
} from "./shared/roam-resident/resident.ts";

export const chatAgents = [
	{ id: "guests", registry: GuestChatAgents },
	{ id: "bots", registry: BotChatAgents },
];

/** A message from Discord or a private nap. What the agent says to it is not for Roam chats reading along here. */
export const fromDiscord = (entry: EntryRecord) =>
	entry.kind === NapInput.kind ||
	(entry.kind === UserEntry.kind &&
		!!(entry.data as { channelId?: string } | undefined)?.channelId);
