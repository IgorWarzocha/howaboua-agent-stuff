// Shared optional Layer 1 registry tokens for resident agents sharing a Roam session.
import { contribute, plugin } from "@earendil-works/pi-roam/v1";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";

/** A resident's own skills are Markdown documents in its chat. */
export const SKILL_PREFIX = "Skill: ";

export type ChatAgent = {
	/** What people call it. Saying it calls the agent, as @Pi does. */
	readonly name: string;
	/** Whether an entry brings in words from somewhere else, such as Discord. The answer goes back there. */
	readonly outside?: (entry: EntryRecord) => boolean;
};

export type ChatAgentPresent = () => ChatAgent | undefined;
type Flag = () => boolean;
type FacetHost = Parameters<typeof contribute>[0];

const bots = plugin("howaboua.bots");
const guests = plugin("howaboua.guests");

/** Who a chat's own agent is there (served by `howaboua.bots`). */
export const BotChatAgents = bots.registry<ChatAgentPresent, ChatAgentPresent>(
	"agents",
	{ version: 1 },
);

/** Who a chat's own agent is there (served by `howaboua.guests`). */
export const GuestChatAgents = guests.registry<
	ChatAgentPresent,
	ChatAgentPresent
>("agents", { version: 1 });

/** True when another resident (e.g. Disca naps) owns quiet rest/rollover on this session. */
export const RestOwners = bots.registry<Flag, Flag>("rest-owners", {
	version: 1,
});

/** True when a BotKind resident is active on this session. */
export const BotPresent = bots.registry<Flag, Flag>("present", {
	version: 1,
});

/** Composes every resident agent contributor on a session, merging all `outside` predicates. */
export function composeChatAgents(
	table: readonly { readonly value: ChatAgentPresent }[],
): ChatAgentPresent {
	return () => {
		const present = table
			.map(({ value }) => value())
			.filter((item): item is ChatAgent => !!item);
		if (!present.length) return undefined;
		if (present.length === 1) return present[0];
		const name =
			present.find((item) => item.name.trim())?.name ?? present[0]!.name;
		const outsides = present.flatMap((item) =>
			item.outside ? [item.outside] : [],
		);
		return {
			name,
			...(outsides.length
				? { outside: (entry: EntryRecord) => outsides.some((fn) => fn(entry)) }
				: {}),
		};
	};
}

/** Contributes a session's resident agent to both Bots and Guests agent registries. */
export function contributeChatAgent(
	host: FacetHost,
	prefix: string,
	present: ChatAgentPresent,
): void {
	contribute(host, `${prefix}-for-bots`, (part) => {
		part.contribute(BotChatAgents, present);
	});
	contribute(host, `${prefix}-for-guests`, (part) => {
		part.contribute(GuestChatAgents, present);
	});
}
