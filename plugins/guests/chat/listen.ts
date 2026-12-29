// A chat tells the server what was said in it, so its guests hear every line once. It starts where they were last told,
// also after a restart, and keeps nothing of its own.
import type { Context, ThingId } from "@earendil-works/pi-roam/v1";
import type { Conversation, Tx } from "@earendil-works/pi-roam/v1/worker";
import type { Callable, Line, Tag } from "../contract.ts";
import type { HubCalls } from "../hub.ts";
import { createChatListener } from "../shared/roam-chat-participation/listen.ts";
import { namesIn } from "../shared/roam-chat-participation/text.ts";
import type { ChatAgent } from "../shared/roam-resident/resident.ts";
import { guestParser } from "./pages.ts";
import type { Spoken } from "./spoken.ts";

export function listen(
	conversation: Conversation,
	commit: <T>(read: (tx: Tx) => Promise<T>, context: Context) => Promise<T>,
	hub: HubCalls,
	present: () => ChatAgent | undefined,
	report: (error: unknown) => void,
	context: Context,
) {
	return createChatListener<Line, Spoken, Callable, Tag>({
		conversation,
		commit,
		present,
		parser: guestParser,
		here: async (ctx) => {
			const { guests, follows } = await hub.here(ctx);
			return { targets: guests, follows };
		},
		heard: (news, ctx) => hub.heard(news, ctx),
		tagsIn: async (lines, guests, before) => {
			const tags: Tag[] = [];
			for (const {
				entry,
				who,
				text,
				agent,
				guest,
				person,
				tagged,
				quiet,
			} of lines) {
				const found =
					agent && !quiet
						? guests.filter(
								(other) => other.guest !== guest && namesIn(text, other.name),
							)
						: [];
				const targets: { guest: ThingId; by: Tag["by"] }[] = [
					...found.map(({ guest: named }) => ({ guest: named, by: null })),
					...(person
						? tagged.map((named) => ({ guest: named, by: person }))
						: []),
				];
				if (!targets.length) continue;
				const around = await before(entry);
				for (const target of targets)
					tags.push({ ...target, entry, who, ...around });
			}
			return tags;
		},
		report,
		context,
	});
}
