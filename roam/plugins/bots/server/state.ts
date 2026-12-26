// Who follows which chat, what each bot still has to be told and what it is working on. Every change is one of these
// functions on the stored state, so a restart goes on where it stopped.
import {
	arr,
	bool,
	int,
	nullable,
	obj,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { Idea, Job, Line, MAY, May, type Tag } from "../contract.ts";
import { AGENT, cut, isNothing, wake as wakeText } from "../tool-copy.ts";

const MAX_LINES = 60;
const MAX_TEXT = 6_000;

const Follow = obj({
	bot: SessionId,
	chat: SessionId,
	/** Off once it was untagged. The row stays, so an old tag read again after a restart doesn't count. */
	on: bool(),
	/** The last entry of the chat it was told or is about to be. */
	seen: int(),
	/** Not told yet. */
	lines: arr(Line),
	/** The lines go out as soon as the bot is free. Until then they wait for the agent's answer. */
	due: bool(),
	/** The chat's agent is at work. */
	running: bool(),
	/** It was told what the agent is still answering. That answer alone doesn't wake it again. */
	asked: bool(),
	/** The chat's agent named it, so it gets a turn for the bot's next words. */
	wanted: bool(),
	/** Who tagged it, until it was told. */
	by: nullable(str()),
	before: arr(Line),
	older: nullable(int()),
	failed: bool(),
});
type Follow = Static<typeof Follow>;

const Outgoing = obj({
	/** The input's request id, so one sent again after a crash arrives once. */
	id: str(),
	bot: SessionId,
	chat: SessionId,
	/** From the chat to the bot, or the other way round. */
	toBot: bool(),
	lines: arr(Line),
	by: nullable(str()),
	before: arr(Line),
	older: nullable(int()),
	text: str(),
	wake: bool(),
	/** A turn for one of its jobs. `chat` is then its own. */
	job: nullable(obj({ title: str(), why: str() })),
	/** It wakes up by itself. `chat` is then its own. */
	woke: bool(),
});
export type Outgoing = Static<typeof Outgoing>;

export const State = obj({
	/** `thing`: the settings entry that makes it a bot. */
	bots: arr(
		obj({
			session: SessionId,
			name: str(),
			thing: str(),
			about: str(),
			face: str(),
			may: May,
		}),
	),
	follows: arr(Follow),
	/** One chat at a time per bot, so its answer has one place to go. */
	work: arr(obj({ bot: SessionId, chat: SessionId, request: str() })),
	outgoing: arr(Outgoing),
	jobs: arr(Job),
	/** Bots that bots suggested, until somebody decides. */
	ideas: arr(Idea),
	/** Bots whose people have left, so they may work on their own ideas. */
	free: arr(SessionId),
	/** Bots busy with one of those right now. */
	own: arr(SessionId),
});
export type State = Static<typeof State>;
export const nobody = (): State => ({
	bots: [],
	follows: [],
	work: [],
	outgoing: [],
	jobs: [],
	ideas: [],
	free: [],
	own: [],
});
/** Version 1 woke the chat's agent for everything a bot said. Version 2 had no jobs, version 3 slept until called, version 4 worked at any time, version 5 suggested nobody and had no switches. */
export function upgrade(old: unknown): State {
	const { bots, follows, outgoing, jobs, ideas, free, own, ...rest } =
		old as State;
	return {
		...rest,
		bots: bots.map((bot) => ({ ...bot, may: bot.may ?? MAY })),
		follows: follows.map((row) => ({ ...row, wanted: row.wanted ?? false })),
		outgoing: outgoing.map((item) => ({
			...item,
			wake: item.wake ?? !item.toBot,
			job: item.job ?? null,
			woke: item.woke ?? false,
		})),
		jobs: (jobs ?? []).map((job) => ({ ...job, own: job.own ?? false })),
		ideas: ideas ?? [],
		free: free ?? [],
		own: own ?? [],
	};
}

/** Whether other agents hear from this chat's agent. Only a bot can be switched off. */
const talks = ({ bots }: State, session: SessionId | undefined) =>
	bots.find((bot) => bot.session === session)?.may.agents ?? true;
/** The bots an agent there may tag. */
export const talking = (state: State, session: SessionId) =>
	talks(state, session) ? state.bots.filter(({ may }) => may.agents) : [];

const find = (state: State, bot: SessionId, chat: SessionId) =>
	state.follows.find((row) => row.bot === bot && row.chat === chat);

function follow(state: State, chat: SessionId, tag: Tag, wanted: boolean) {
	const old = find(state, tag.bot, chat);
	if (old?.on) {
		if (tag.entry > old.seen) old.wanted ||= wanted;
		// Called by a person: it doesn't wait for the agent's answer.
		if (tag.by !== null && tag.entry > old.seen) old.due = true;
		return;
	}
	if (old && tag.entry <= old.seen) return;
	const row: Follow = {
		bot: tag.bot,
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

/** News from a chat. Every line reaches every bot there once, whoever tagged it how often. */
export function heard(
	state: State,
	chat: SessionId,
	{
		lines,
		tags,
		settled,
	}: { lines: readonly Line[]; tags: readonly Tag[]; settled: boolean },
) {
	const speaker = ({ entry }: { entry: number }) => {
		const line = lines.find((item) => item.entry === entry);
		return line?.own ? chat : line?.bot;
	};
	const allowed = tags.filter(
		(tag) =>
			tag.by !== null || (talks(state, tag.bot) && talks(state, speaker(tag))),
	);
	for (const tag of allowed)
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
				.filter(({ bot }) => bot !== row.bot)
				.map(({ since, ...line }) => ({
					...line,
					text: cut(line.text, MAX_TEXT),
					// Named in it, so it gets its turn whatever it was told directly.
					...(since === undefined ||
					allowed.some((tag) => tag.bot === row.bot && tag.entry === line.entry)
						? {}
						: { since }),
				})),
		].slice(-MAX_LINES);
		row.running = !settled;
		// A turn may end without a word here, and what others said meanwhile still counts.
		if (settled && (fresh.length || ended)) {
			const hears = talks(state, row.bot);
			// What agents say is still there to read, but only where both sides talk to agents does it bring a turn.
			const news = row.lines.filter((line) =>
				line.own || line.bot
					? hears && talks(state, line.own ? chat : line.bot)
					: true,
			);
			if (news.some(({ own }) => !own || (fresh.length && !row.asked)))
				row.due = true;
			row.asked = false;
		}
		if (!row.lines.length) row.due = false;
	}
	hand(state);
}

/** Gives every free bot the chat that waited longest. */
function hand(state: State) {
	for (const { session: bot } of state.bots) {
		if (state.work.some((work) => work.bot === bot)) continue;
		const at = state.follows.findIndex(
			(row) => row.bot === bot && row.on && row.due && row.lines.length,
		);
		const [row] = at < 0 ? [] : state.follows.splice(at, 1);
		if (!row) continue;
		const { chat, lines, by, before, older } = row;
		const id = uuidv7();
		state.work.push({ bot, chat, request: id });
		state.outgoing.push({
			id,
			bot,
			chat,
			toBot: true,
			lines,
			by,
			before,
			older,
			text: "",
			wake: true,
			job: null,
			woke: false,
		});
		// To the back of the queue.
		state.follows.push({
			...row,
			lines: [],
			due: false,
			asked: row.running,
			by: null,
			before: [],
			older: null,
		});
	}
}

export function answered(
	state: State,
	bot: SessionId,
	{
		request,
		text,
		failed,
		calls,
	}: {
		request: string;
		text: string;
		failed: boolean;
		/** It calls the chat's agent. */
		calls: boolean;
	},
) {
	const work = state.work.find((item) => item.request === request);
	if (!work || work.bot !== bot) return;
	state.work = state.work.filter((item) => item !== work);
	const row = find(state, bot, work.chat);
	if (row) row.failed = failed;
	if (row && !failed && text.trim() && !isNothing(text)) {
		const wake = talks(state, bot) && (row.wanted || calls);
		row.wanted = false;
		// What the agent says from now on is a reply, so the bot hears it.
		if (wake) row.asked = false;
		state.outgoing.push({
			id: `${request}:answer`,
			bot,
			chat: work.chat,
			toBot: false,
			lines: [],
			by: null,
			before: [],
			older: null,
			text,
			wake,
			job: null,
			woke: false,
		});
	}
	hand(state);
}

/** Whether a name can still be taken. The agents are called something too. */
export const isTaken = ({ bots }: State, name: string, except?: SessionId) => {
	const wanted = name.toLowerCase();
	return (
		!!wanted &&
		(wanted === AGENT.toLowerCase() ||
			bots.some(
				(bot) => bot.session !== except && bot.name.toLowerCase() === wanted,
			))
	);
};

export function wakeBot(state: State, bot: SessionId) {
	state.own.push(bot);
	const may = state.bots.find(({ session }) => session === bot)?.may;
	state.outgoing.push({
		id: uuidv7(),
		bot,
		chat: bot,
		toBot: true,
		lines: [],
		by: null,
		before: [],
		older: null,
		text: wakeText(may?.curious ?? true),
		wake: true,
		job: null,
		woke: true,
	});
}

/** The bot leaves. What it still says in this turn is posted. */
export function leave(state: State, bot: SessionId, chat: SessionId) {
	const row = find(state, bot, chat);
	if (row) Object.assign(row, { on: false, lines: [], due: false });
}

/** Answers whether the bot was busy with that chat. */
export function untag(state: State, bot: SessionId, chat: SessionId) {
	leave(state, bot, chat);
	state.outgoing = state.outgoing.filter(
		(item) => item.bot !== bot || item.chat !== chat,
	);
	const work = state.work.find(
		(item) => item.bot === bot && item.chat === chat,
	);
	state.work = state.work.filter((item) => item !== work);
	hand(state);
	return !!work;
}

export function forgetBot(state: State, session: SessionId) {
	state.bots = state.bots.filter((bot) => bot.session !== session);
	const others = ({ bot }: { bot: SessionId }) => bot !== session;
	state.follows = state.follows.filter(others);
	state.work = state.work.filter(others);
	state.outgoing = state.outgoing.filter(others);
	state.jobs = state.jobs.filter(others);
	state.ideas = state.ideas.filter(others);
	state.free = state.free.filter((bot) => bot !== session);
	state.own = state.own.filter((bot) => bot !== session);
}

export function forgetSession(state: State, session: SessionId) {
	forgetBot(state, session);
	const others = ({ chat }: { chat: SessionId }) => chat !== session;
	state.follows = state.follows.filter(others);
	state.work = state.work.filter(others);
	state.outgoing = state.outgoing.filter(others);
	hand(state);
}
