// Who follows which chat and what each guest still has to read. Every change is one of these functions on the stored
// state, so a restart goes on where it stopped.
import {
	arr,
	bool,
	GroupId,
	int,
	nullable,
	obj,
	PersonId,
	SessionId,
	type Static,
	str,
	ThingId,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Line, May, Reach, type Tag } from "../contract.ts";
import { AGENT, cut } from "../tool-copy.ts";

const MAX_LINES = 60;
const MAX_TEXT = 6_000;
/** A guest that was called and never came is called again for what is said after this. */
const CALL_AGAIN_MS = 10 * 60_000;

export const Guest = obj({
	guest: ThingId,
	person: PersonId,
	/** Where it lives, and the group that holds its access there. */
	place: WorkspaceId,
	group: GroupId,
	name: str(),
	about: str(),
	face: str(),
	may: May,
	reach: Reach,
	/** The routine's key in the vault. Empty: none. */
	routineKey: str(),
	/** Of its key for Roam. Empty: it has none. */
	hash: str(),
});
export type Guest = Static<typeof Guest>;

const WAITING = {
	lines: arr(Line),
	/** Who tagged it, until it was told. */
	by: nullable(str()),
	before: arr(Line),
	older: nullable(int()),
};
/** What a guest hasn't read yet. */
export const Waiting = obj({ chat: SessionId, ...WAITING });
export type Waiting = Static<typeof Waiting>;

const Follow = obj({
	guest: ThingId,
	chat: SessionId,
	/** Off once it was removed. The row stays, so an old tag read again after a restart doesn't count. */
	on: bool(),
	/** The last entry of the chat it was told or is about to be. */
	seen: int(),
	...WAITING,
	/** Worth a call. Until then the lines wait for the agent's answer. */
	due: bool(),
	/** The chat's agent is at work. */
	running: bool(),
	/** It read what the agent is still answering. That answer alone doesn't call it again. */
	asked: bool(),
	/** The chat's agent named it, so it gets a turn for the guest's next words. */
	wanted: bool(),
	failed: bool(),
});
type Follow = Static<typeof Follow>;

/** Something new waits for a guest. Only the id leaves Roam: the guest comes and reads. `chat` is null for Feed activity. */
const Call = obj({
	id: str(),
	guest: ThingId,
	chat: nullable(SessionId),
	/** When it was passed on. 0: nobody took it yet. */
	rung: int(),
});

const Outgoing = obj({
	/** The input's request id, so one sent again after a crash arrives once. */
	id: str(),
	guest: ThingId,
	chat: SessionId,
	text: str(),
	wake: bool(),
	quiet: bool(),
});
export type Outgoing = Static<typeof Outgoing>;

export const State = obj({
	guests: arr(Guest),
	follows: arr(Follow),
	calls: arr(Call),
	outgoing: arr(Outgoing),
	/** The last chats guests started, so a retry finds its own instead of making another. */
	starts: arr(obj({ request: str(), chat: SessionId })),
	/** Where guests knock that are reached from here. */
	port: int(),
});
export type State = Static<typeof State>;
export const nobody = (): State => ({
	guests: [],
	follows: [],
	calls: [],
	outgoing: [],
	starts: [],
	port: 8804,
});

/** Version 1 had only chat calls (`chat: SessionId`). */
export function upgrade(old: unknown): State {
	return old as State;
}

const find = (state: State, guest: ThingId, chat: SessionId) =>
	state.follows.find((row) => row.guest === guest && row.chat === chat);
/** Whether agents and this guest hear from each other. */
const talks = ({ guests }: State, id: ThingId) =>
	guests.find(({ guest }) => guest === id)?.may.agents ?? false;

const hangUp = (state: State, guest: ThingId, chat: SessionId) => {
	state.calls = state.calls.filter(
		(call) => call.guest !== guest || call.chat !== chat,
	);
};

function follow(state: State, chat: SessionId, tag: Tag, wanted: boolean) {
	const old = find(state, tag.guest, chat);
	if (old?.on) {
		if (tag.entry <= old.seen) return;
		old.wanted ||= wanted;
		// Called by a person: it doesn't wait for the agent's answer, and one that didn't come is called once more.
		if (tag.by !== null) {
			old.due = true;
			hangUp(state, tag.guest, chat);
		}
		return;
	}
	if (old && tag.entry <= old.seen) return;
	const row: Follow = {
		guest: tag.guest,
		chat,
		on: true,
		seen: tag.entry - 1,
		lines: [],
		due: true,
		running: true,
		asked: false,
		wanted,
		by: tag.who,
		before: tag.before,
		older: tag.older,
		failed: false,
	};
	if (old) Object.assign(old, row);
	else state.follows.push(row);
}

/** News from a chat. Every line reaches every guest there once, whoever tagged it how often. */
export function heard(
	state: State,
	chat: SessionId,
	{
		lines,
		tags,
		settled,
	}: { lines: readonly Line[]; tags: readonly Tag[]; settled: boolean },
) {
	for (const tag of tags)
		if (tag.by !== null || talks(state, tag.guest))
			follow(
				state,
				chat,
				tag,
				lines.some(({ entry, own }) => entry === tag.entry && own),
			);
	for (const row of state.follows) {
		if (row.chat !== chat || !row.on) continue;
		const fresh = lines.filter(({ entry }) => entry > row.seen);
		const ended = row.running && settled;
		row.seen = Math.max(row.seen, ...lines.map(({ entry }) => entry));
		row.lines = [
			...row.lines,
			...fresh
				.filter(({ guest, quiet }) => guest !== row.guest && !quiet)
				.map((line) => ({ ...line, text: cut(line.text, MAX_TEXT) })),
		].slice(-MAX_LINES);
		row.running = !settled;
		// A stopped agent says nothing more, and what was said to it still counts.
		if (settled && (fresh.length || ended)) {
			// What agents say is still there to read, but brings no call unless it talks with them.
			const news = row.lines.filter(
				({ agent }) => !agent || talks(state, row.guest),
			);
			if (news.some(({ own }) => !own || !row.asked)) row.due = true;
			row.asked = false;
		}
		if (!row.lines.length) row.due = false;
	}
	callAll(state);
}

/** While a guest hasn't come yet, what is new waits with the rest and costs no second call. */
function callAll(state: State) {
	for (const row of state.follows) {
		if (!row.on || !row.due) continue;
		row.due = false;
		const { guest, chat } = row;
		const open = state.calls.find(
			(call) => call.guest === guest && call.chat === chat,
		);
		if (open && (!open.rung || Date.now() - open.rung < CALL_AGAIN_MS))
			continue;
		hangUp(state, guest, chat);
		state.calls.push({ id: uuidv7(), guest, chat, rung: 0 });
	}
}

/** What became of a call: passed on, or the guest can't be reached. What it missed stays for the next one. */
export function rung(
	state: State,
	guest: ThingId,
	id: string,
	reached: boolean,
) {
	const call = state.calls.find(
		(item) => item.id === id && item.guest === guest,
	);
	if (!call) return;
	if (call.chat !== null) {
		const row = find(state, call.guest, call.chat);
		if (row) row.failed = !reached;
	}
	if (reached) call.rung = Date.now();
	else state.calls = state.calls.filter((item) => item.id !== id);
}

/** Queues a lightweight wake id for Feed activity without storing any post content. */
export function wakeFeed(
	state: State,
	guest: ThingId,
	authorKind: "person" | "bot" | "guest" | "session" | "routine" | "github",
): "queued" | "skipped" {
	const found = state.guests.find((item) => item.guest === guest);
	if (!found) return "skipped";
	if (authorKind !== "person" && !found.may.agents) return "skipped";
	const open = state.calls.find(
		(call) => call.guest === guest && call.chat === null,
	);
	if (open && (!open.rung || Date.now() - open.rung < CALL_AGAIN_MS))
		return "skipped";
	state.calls = state.calls.filter(
		(call) => call.guest !== guest || call.chat !== null,
	);
	state.calls.push({ id: uuidv7(), guest, chat: null, rung: 0 });
	return "queued";
}

/** A read may finish after another wake replaced the one it started with. */
export function collectFeed(state: State, guest: ThingId, id: string) {
	state.calls = state.calls.filter(
		(call) => call.guest !== guest || call.chat !== null || call.id !== id,
	);
}

/** The guest came and read what waited for it, in one chat or all of them. */
export function collected(
	state: State,
	guest: ThingId,
	chats: readonly SessionId[],
) {
	for (const chat of chats) {
		hangUp(state, guest, chat);
		const row = find(state, guest, chat);
		if (row)
			Object.assign(row, {
				lines: [],
				due: false,
				asked: row.running,
				by: null,
				before: [],
				older: null,
				failed: false,
			});
	}
}

/** What waits for a guest. */
export const waiting = (state: State, guest: ThingId): Waiting[] =>
	state.follows.flatMap((row) =>
		row.guest === guest && row.on && row.lines.length
			? [
					{
						chat: row.chat,
						lines: row.lines,
						by: row.by,
						before: row.before,
						older: row.older,
					},
				]
			: [],
	);

/** A guest speaks up. In a chat it wasn't in, it reads along from `seen` on. */
export function say(
	state: State,
	guest: ThingId,
	{
		chat,
		seen,
		request,
		text,
		wake,
	}: {
		chat: SessionId;
		seen: number;
		request: string;
		text: string;
		/** It calls the chat's agent. */
		wake: boolean;
	},
) {
	const old = find(state, guest, chat);
	const row: Follow = old?.on
		? old
		: {
				guest,
				chat,
				on: true,
				seen,
				lines: [],
				due: false,
				running: false,
				asked: false,
				wanted: false,
				by: null,
				before: [],
				older: null,
				failed: false,
			};
	if (!old) state.follows.push(row);
	else if (old !== row) Object.assign(old, row);
	const wakes = talks(state, guest) && (wake || row.wanted);
	if (old) {
		old.wanted = false;
		// What the agent says from now on is a reply, so the guest hears it.
		if (wakes) old.asked = false;
	}
	// Sent again after a lost answer: once is enough.
	if (!state.outgoing.some(({ id }) => id === request))
		state.outgoing.push({
			id: request,
			guest,
			chat,
			text,
			wake: wakes,
			quiet: !talks(state, guest),
		});
}

export function leave(state: State, guest: ThingId, chat: SessionId) {
	hangUp(state, guest, chat);
	const row = find(state, guest, chat);
	if (row) Object.assign(row, { on: false, lines: [], due: false });
}

export function forgetGuest(state: State, id: ThingId) {
	const others = ({ guest }: { guest: ThingId }) => guest !== id;
	state.guests = state.guests.filter(others);
	state.follows = state.follows.filter(others);
	state.calls = state.calls.filter(others);
	state.outgoing = state.outgoing.filter(others);
}

export function forgetChat(state: State, session: SessionId) {
	const others = ({ chat }: { chat: SessionId | null }) => chat !== session;
	state.follows = state.follows.filter(others);
	state.calls = state.calls.filter(others);
	state.outgoing = state.outgoing.filter(others);
}

/** Whether a name can still be taken. The agents are called something too. */
export const isTaken = ({ guests }: State, name: string, except: ThingId) =>
	name.toLowerCase() === AGENT.toLowerCase() ||
	guests.some(
		(item) =>
			item.guest !== except && item.name.toLowerCase() === name.toLowerCase(),
	);
