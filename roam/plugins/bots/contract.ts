import {
	arr,
	bool,
	editor,
	int,
	method,
	nul,
	nullable,
	obj,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

/** One word, so "@Name" in an answer names exactly one bot. Empty until it has one. */
export const BotName = str({ max: 32, pattern: "^[^\\s@]*$" });
/** What it is good for, for whoever wonders whom to tag. */
export const About = str({ max: 80 });
/** A small picture as a data URL, empty for none. */
export const Face = str({ max: 40_000 });
export const FACE_SIZE = 96;

export const PAGES = ["me", "people", "decisions"] as const;
const Pages = obj({
	me: DocumentId,
	people: DocumentId,
	decisions: DocumentId,
});

/** What it does with its time once nobody has needed it for a while. */
export const Rest = obj({
	/** Tokens a window may hold before it starts fresh. */
	freshAt: int({ min: 16_000, max: 1_000_000 }),
	/** It also does the things in `prompt`, or the usual ones when that is empty. */
	away: bool(),
	prompt: str({ max: 8_000 }),
});
export type Rest = Static<typeof Rest>;
export const REST: Rest = { freshAt: 128_000, away: true, prompt: "" };

/** Makes the chat it sits in a bot. */
export const BotKind = botsPlugin.thing("resident", {
	implements: AgentTools,
	version: 2,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		handle: BotName,
		about: About,
		face: Face,
		pages: Pages,
		rest: Rest,
	},
	methods: {
		introduce: method(
			obj({ handle: opt(BotName), about: opt(About), face: opt(Face) }),
			nul(),
		),
		setRest: method(Rest, nul()),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["handle", "about", "pages", "rest", "introduce"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"handle",
				"about",
				"face",
				"pages",
				"rest",
				"introduce",
				"setRest",
			],
			atLeast: editor,
		},
	},
	input: obj({ handle: BotName }),
});

export const Bot = obj({ session: SessionId, name: str(), about: str() });
export type Bot = Static<typeof Bot>;
const FacedBot = obj({
	session: SessionId,
	name: str(),
	about: str(),
	face: str(),
});
export type FacedBot = Static<typeof FacedBot>;

export const BotMention = defineMentionType(
	botsPlugin.id("bot"),
	obj({ session: SessionId }),
);

/** Something said in a chat. `entry` is its place there. */
export const Line = obj({
	entry: int(),
	who: str(),
	text: str(),
	/** The bot that said it, so it isn't told its own words. */
	bot: opt(SessionId),
	/** The chat's own agent said it, which ends an exchange. */
	own: opt(bool()),
});
export type Line = Static<typeof Line>;

/** Somebody named a bot. `by` is null when an agent did. */
export const Tag = obj({
	entry: int(),
	bot: SessionId,
	by: nullable(PersonId),
	who: str(),
	/** The exchange before it. */
	before: arr(Line),
	/** There is more before this entry. */
	older: nullable(int()),
});
export type Tag = Static<typeof Tag>;

/** What a bot is told from a chat, as its own conversation keeps it. */
export type ChatNews = {
	request: string;
	chat: SessionId;
	name: string;
	/** Who tagged it. Only the first time. */
	by?: string;
	before?: Line[];
	lines: Line[];
};
export const FromChat = botsPlugin.entry<ChatNews>("from-chat");

/** The first message in a new bot's chat. */
export const Welcome = botsPlugin.entry<Record<string, never>>("welcome");

/** The bot has time for itself, in its own chat. `full`: only to start fresh. */
export const RestTime = botsPlugin.entry<{ reason: "quiet" | "full" }>("rest");

/** What a bot says in somebody else's chat. */
export const BotPost = botsPlugin.entry<{
	bot: SessionId;
	text: string;
}>("post");

/** The server, for a session's own worker: as a chat that bots follow, and as a bot. */
export const Hub = botsPlugin.remote("hub", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** The bots an agent here may tag, and how far each one that follows has been told. */
		here: method(
			obj({}),
			obj({
				bots: arr(Bot),
				follows: arr(obj({ bot: SessionId, seen: int() })),
			}),
		),
		heard: method(
			obj({ lines: arr(Line), tags: arr(Tag), settled: bool() }),
			nul(),
		),
		answered: method(
			obj({ request: str(), text: str(), failed: bool() }),
			nul(),
		),
		read: method(obj({ chat: opt(str()), before: opt(int()) }), str()),
		leave: method(obj({ chat: str() }), nul()),
	},
});

export const Post = obj({
	bot: SessionId,
	name: str(),
	text: str(),
	request: str(),
	/** The chat's agent gets a turn for it. Otherwise it reads it with its next one. */
	wake: bool(),
});

/** The server's way into a chat that bots follow. */
export const ChatWorker = botsPlugin.remote("chat-worker", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		page: method(
			obj({ before: opt(int()) }),
			obj({ lines: arr(Line), older: nullable(int()) }),
		),
		/** Says something as a bot. */
		post: method(Post, nul()),
	},
});

/** The bots the person on the page may tag. */
export const Taggable = botsPlugin.remote("taggable", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bots: arr(FacedBot) },
});

/** The bots following a chat, for the people in it. */
export const Following = botsPlugin.remote("following", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		bots: arr(
			obj({
				session: SessionId,
				name: str(),
				face: str(),
				working: bool(),
				/** Its last turn for this chat failed. */
				failed: bool(),
			}),
		),
	},
	methods: { untag: method(obj({ bot: SessionId }), nul()) },
});
