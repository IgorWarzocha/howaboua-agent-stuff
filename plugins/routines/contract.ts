import {
	arr,
	bool,
	editor,
	EpochMs,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { routinesPlugin } from "./plugin.ts";

export const SWITCHES = [
	"save",
	"list",
	"pause",
	"resume",
	"run",
	"remove",
] as const;
export const RoutinesKind = routinesPlugin.thing(
	"tools",
	toolSwitches(SWITCHES, "Routines"),
);

export const EndingKind = oneOf("quiet", "post", "wake", "failed");
export const PostTarget = oneOf("chat", "feed", "both");
const CellTool = oneOf("exec", "codemode");
const Run = obj({
	at: EpochMs,
	ending: EndingKind,
	text: str(),
	/** What the agent's work cost, in dollars. */
	cost: opt(num()),
});
export type Run = Static<typeof Run>;

const kept = {
	name: str(),
	/** As written: see schedule.ts. */
	schedule: str(),
	zone: str(),
	script: str(),
	/** JSON text. */
	memory: str(),
	tool: CellTool,
	/** Its own conversation, where the runs are. 0: it has no script. */
	conversation: int(),
	/** What the agent is told: at the time, or with a script only when that wakes it. */
	prompt: str(),
	/** The agent does it in the chat instead of aside. */
	inChat: bool(),
	/** Also publish posts from this routine to the Feed when Feed is installed. */
	feed: opt(bool()),
};
/** `suggested` waits for a person in the Inbox. `declined` stays, so it isn't suggested again. */
const State = oneOf("on", "suggested", "declined");
export const Routine = obj({
	id: str(),
	session: SessionId,
	...kept,
	state: State,
	/** Why the agent suggested it. */
	why: str(),
	paused: bool(),
	/** 0: it never runs again. */
	nextAt: EpochMs,
	runs: int(),
	/** Runs since the last one that said something. */
	quiet: int(),
	/** Newest first. */
	recent: arr(Run),
});
export type Routine = Static<typeof Routine>;

/** Check before a trial run and again in the save transaction. An Inbox answer names the row, not a revision. */
export function saveConflict(
	state: Routine["state"] | undefined,
	suggesting: boolean,
) {
	if (state === "suggested")
		return "Wait for the user to answer this suggestion in the Inbox";
	if (!suggesting) return;
	if (state === "declined")
		return "The user said no to this before. Save it without suggest only if they ask for it";
	if (state === "on") return "That routine is already running";
}

const Named = obj({ name: str({ min: 1, max: 80 }) });
const Chosen = obj({ session: SessionId, name: str() });

/** A session's routines, for its own worker: the agent's tools. */
export const OwnRoutines = routinesPlugin.remote("own", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** With `why` it is a suggestion, which waits for a person. */
		save: method(obj({ ...kept, said: opt(Run), why: str() }), Routine),
		list: method(obj({}), arr(Routine)),
		pause: method(Named, Routine),
		resume: method(Named, Routine),
		run: method(Named, Routine),
		remove: method(Named, nul()),
	},
});

/** Every routine of the Pi on the page, for its owners. */
export const RoutinesPage = routinesPlugin.remote("page", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { routines: arr(Routine) },
	methods: {
		pause: method(Chosen, nul()),
		resume: method(Chosen, nul()),
		run: method(Chosen, nul()),
		remove: method(Chosen, nul()),
	},
});

/** The agent's idea for a routine. It starts when somebody says yes. */
export const Suggestion = routinesPlugin.request("suggestion", {
	version: 1,
	input: obj({
		name: str(),
		schedule: str(),
		why: str(),
		prompt: str(),
		script: str(),
	}),
	answer: obj({}),
	raisedBy: "agents",
	answeredBy: { atLeast: editor },
	title: messages.message("suggestion"),
	describe: ({ name }) => `Start the routine "${name}"`,
});

export const FeedCard = obj({
	code: str(),
	title: opt(str()),
});
export type FeedCard = Static<typeof FeedCard>;

export const FeedLink = obj({
	label: str(),
	url: str(),
});
export type FeedLink = Static<typeof FeedLink>;

export const Job = obj({
	name: str(),
	script: str(),
	memory: str(),
	tool: CellTool,
	conversation: int(),
	prompt: str(),
	inChat: bool(),
	/** What it said the last few times. */
	reports: arr(str()),
	/** One per due time, so a run repeated after a crash is said once. */
	request: str(),
	/** Optional JSON-encoded triggering event for `on <pattern>` routines. */
	event: opt(str()),
});
export type Job = Static<typeof Job>;
export const Outcome = obj({
	ending: EndingKind,
	text: str(),
	memory: opt(str()),
	cost: opt(num()),
	/** It never runs again. */
	done: opt(bool()),
	/** Text to publish to the Feed, when different from `text` or explicitly requested. */
	feedText: opt(str()),
	/** Optional interactive card to attach when publishing to Feed. */
	feedCard: opt(FeedCard),
	/** Optional URL links to attach when publishing to Feed. */
	feedLinks: opt(arr(FeedLink)),
	/** Where a script post should be delivered. */
	postTo: opt(PostTarget),
});
export type Outcome = Static<typeof Outcome>;

/** Runs routines on the session's worker, for the server. */
export const Runner = routinesPlugin.remote("runner", {
	version: 5,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		run: method(Job, Outcome),
		steerAlert: method(
			obj({ name: str(), text: str(), request: str() }),
			bool(),
		),
		feedFailed: method(obj({ name: str(), request: str() }), nul()),
	},
});
