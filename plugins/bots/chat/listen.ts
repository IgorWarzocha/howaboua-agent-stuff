// A chat tells the server what was said in it, so its bots hear every line once. It starts where they were last told,
// also after a restart, and keeps nothing of its own.
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { Conversation, Tx } from "@earendil-works/pi-roam/v1/worker";
import type { ChatAgent } from "../agent.ts";
import type { Bot, Line, Tag } from "../contract.ts";
import type { HubCalls } from "../hub.ts";
import { createChatListener } from "../shared/roam-chat-participation/listen.ts";
import { namesIn } from "../shared/roam-chat-participation/text.ts";
import { botParser, type Spoken } from "./spoken.ts";

export function listen(
	conversation: Conversation,
	commit: <T>(read: (tx: Tx) => Promise<T>, context: Context) => Promise<T>,
	hub: HubCalls,
	present: () => ChatAgent | undefined,
	report: (error: unknown) => void,
	context: Context,
) {
	return createChatListener<Line, Spoken, Bot, Tag>({
		conversation,
		commit,
		present,
		parser: botParser,
		here: async (ctx) => {
			const { bots, follows } = await hub.here(ctx);
			return { targets: bots, follows };
		},
		heard: (news, ctx) => hub.heard(news, ctx),
		tagsIn: async (lines, bots, before) => {
			const tags: Tag[] = [];
			for (const { entry, who, text, agent, bot, person, tagged } of lines) {
				const found = agent
					? bots.filter(
							(other) => other.session !== bot && namesIn(text, other.name),
						)
					: [];
				const targets: { bot: SessionId; by: Tag["by"] }[] = [
					...found.map(({ session }) => ({ bot: session, by: null })),
					...(person
						? tagged.map((session) => ({ bot: session, by: person }))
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
