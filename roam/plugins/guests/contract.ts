import {
	arr,
	bool,
	editor,
	int,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	participant,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { messages } from "./messages.ts";
import { guestsPlugin } from "./plugin.ts";

/** One word, so "@Name" in an answer names exactly one guest. */
export const GuestName = str({ min: 1, max: 32, pattern: "^[^\\s@]+$" });
/** What it is good for, for whoever wonders whom to tag. */
export const About = str({ max: 80 });
/** A small picture as a data URL, empty for none. */
export const Face = str({ max: 40_000 });
export const FACE_SIZE = 96;

/** Switched off by a person, it can't, whatever it is told. */
export const May = obj({
	/** Agents hear from it, tag it and are woken by it. */
	agents: bool(),
	/** Answer questions that wait for people. */
	answer: bool(),
});
export type May = Static<typeof May>;
export const MAY: May = { agents: true, answer: true };

/** How it is reached. `bridge`: Agent Bridge does it. The others run here: a signed MCP event, or a routine's webhook. */
export const Through = oneOf("bridge", "events", "grokbot");
export type Through = Static<typeof Through>;
export const Reach = obj({
	through: Through,
	/** The routine's address. */
	url: str({ max: 500 }),
	/** Its key also lets it speak as the other Grok Bots made in the same place. */
	several: bool(),
});
export type Reach = Static<typeof Reach>;

/** An agent that lives outside Roam (v1 base retained for evolution compatibility). */
const GuestKindV1 = guestsPlugin.thing("guest", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		handle: str(),
		about: About,
		face: Face,
		may: May,
		reach: Reach,
		/** Its routine's key is in the vault. */
		routineKey: bool(),
		/** It has a key for Roam. The key itself is never kept. */
		keyed: bool(),
		/** Something is waiting to pass on its calls. */
		connected: bool(),
		/** Where it knocks when it is reached from here. Empty when that doesn't run. */
		address: str(),
		port: int(),
		/** Why it doesn't run. */
		problem: str(),
	},
	methods: {
		introduce: method(
			obj({ handle: opt(GuestName), about: opt(About), face: opt(Face) }),
			nul(),
		),
		setMay: method(May, nul()),
		/** An empty routine key keeps the one before. */
		setReach: method(
			obj({ reach: Reach, routineKey: str({ max: 500 }) }),
			nul(),
		),
		setPort: method(obj({ port: int({ min: 1, max: 65_535 }) }), nul()),
		/** Replaces the one before, which stops working at once. */
		newKey: method(obj({}), obj({ key: str() })),
	},
	ticks: {
		call: {
			label: messages.message("tickCall"),
			for: "people",
			gives: ["handle", "about", "face"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"handle",
				"about",
				"face",
				"may",
				"reach",
				"routineKey",
				"keyed",
				"connected",
				"address",
				"port",
				"problem",
				"introduce",
				"setMay",
				"setReach",
				"setPort",
				"newKey",
			],
			atLeast: editor,
		},
	},
	input: obj({ handle: GuestName, through: opt(Through) }),
});

/** An agent that lives outside Roam (v2: shared HTTP port moved to PiSettings). */
export const GuestKind = GuestKindV1.evolve((e) =>
	e.removeMethod("setPort").changeTick("configure", {
		gives: [
			"handle",
			"about",
			"face",
			"may",
			"reach",
			"routineKey",
			"keyed",
			"connected",
			"address",
			"port",
			"problem",
			"introduce",
			"setMay",
			"setReach",
			"newKey",
		],
	}),
);

/** Install-wide Guests HTTP settings in This Pi → Guests (owner only). */
export const GuestsSettings = guestsPlugin.remote("settings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		port: int(),
		address: str(),
		problem: str(),
		guests: arr(
			obj({
				guest: ThingId,
				name: str(),
				place: WorkspaceId,
				through: Through,
				connected: bool(),
			}),
		),
	},
	methods: {
		setPort: method(obj({ port: int({ min: 1, max: 65_535 }) }), nul()),
		again: method(obj({}), nul()),
	},
});

/** Who can be tagged. */
export const Callable = obj({ guest: ThingId, name: str(), about: str() });
export type Callable = Static<typeof Callable>;
export const Faced = obj({
	guest: ThingId,
	name: str(),
	about: str(),
	face: str(),
});
export type Faced = Static<typeof Faced>;

export const GuestMention = defineMentionType(
	guestsPlugin.id("guest"),
	obj({ guest: ThingId }),
);

/** Something said in a chat. `entry` is its place there. */
export const Line = obj({
	entry: int(),
	who: str(),
	text: str(),
	/** The guest that said it, so it isn't told its own words. */
	guest: opt(ThingId),
	/** An agent said it. */
	agent: opt(bool()),
	/** The chat's own agent said it, which ends an exchange. */
	own: opt(bool()),
	/** Of a guest that doesn't talk with agents. Only people read it. */
	quiet: opt(bool()),
});
export type Line = Static<typeof Line>;

/** Somebody named a guest. `by` is null when an agent did. */
export const Tag = obj({
	entry: int(),
	guest: ThingId,
	by: nullable(PersonId),
	who: str(),
	/** The exchange before it. */
	before: arr(Line),
	/** There is more before this entry. */
	older: nullable(int()),
});
export type Tag = Static<typeof Tag>;

/** What a guest says in a chat. */
export type Posted = {
	guest: ThingId;
	text: string;
	quiet?: boolean;
	/** It called nobody's agent, so no turn began with it. */
	aside?: boolean;
};
export const GuestPost = guestsPlugin.entry<Posted>("post");

export const GuestStatus = obj({
	port: int(),
	address: str(),
	problem: str(),
	guests: arr(
		obj({
			guest: ThingId,
			name: str(),
			about: str(),
			through: Through,
			keyed: bool(),
			connected: bool(),
			may: May,
		}),
	),
});
export type GuestStatus = Static<typeof GuestStatus>;

/** The server, for a chat's own worker. */
export const Hub = guestsPlugin.remote("hub", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** Whom an agent here may tag, and how far each guest that follows has been told. */
		here: method(
			obj({}),
			obj({
				guests: arr(Callable),
				follows: arr(obj({ guest: ThingId, seen: int() })),
			}),
		),
		heard: method(
			obj({ lines: arr(Line), tags: arr(Tag), settled: bool() }),
			nul(),
		),
		/** Effective non-secret guest status visible in this session. */
		status: method(obj({}), GuestStatus),
	},
});

export const Post = obj({
	guest: ThingId,
	name: str(),
	text: str(),
	request: str(),
	/** The chat's agent gets a turn for it. Otherwise it reads it with its next one. */
	wake: bool(),
	/** For people only: agents don't get to read it. */
	quiet: bool(),
});

/** The server's way into a chat. */
export const ChatWorker = guestsPlugin.remote("chat-worker", {
	version: 3,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		page: method(
			obj({ before: opt(int()) }),
			obj({ lines: arr(Line), older: nullable(int()) }),
		),
		post: method(Post, bool()),
		/** What the chat's own agent is called there. Empty: only Pi. */
		agent: method(obj({}), str()),
	},
});

/** The guests the person on the page may tag. */
export const Taggable = guestsPlugin.remote("taggable", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { guests: arr(Faced) },
	methods: {
		/** Looks again at whom they may tag: access can change without any guest changing. */
		look: method(obj({}), nul()),
	},
});

/** The guests following a chat, for the people in it. */
export const Following = guestsPlugin.remote("following", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		guests: arr(
			obj({
				guest: ThingId,
				name: str(),
				face: str(),
				/** It was called and hasn't come yet. */
				called: bool(),
				/** Nobody could pass on its last call. */
				failed: bool(),
			}),
		),
	},
	methods: { untag: method(obj({ guest: ThingId }), nul()) },
});
