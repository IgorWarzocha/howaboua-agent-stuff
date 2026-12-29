// Who follows which chat, what each bot still has to be told and what it is working on. Every change is one of these
// functions on the stored state, so a restart goes on where it stopped.
import {
	arr,
	bool,
	int,
	invalid,
	nullable,
	obj,
	opt,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	DirectMessageData,
	type DirectMessageNews,
	type DirectMessageReceipt,
	FeedWakeData,
	type FeedWakeNews,
	Idea,
	Job,
	Line,
	MAY,
	May,
	type Tag,
} from "../contract.ts";
import { AGENT, cut, isNothing, wake as wakeText } from "../tool-copy.ts";

const MAX_LINES = 60;
const MAX_TEXT = 6_000;
const MAX_DIRECT_HOPS = 6;
const MAX_PAIR_MESSAGES = 8;
const MAX_SENDER_MESSAGES = 16;
const DIRECT_WINDOW_MS = 10 * 60_000;
const DIRECT_CHAIN_WINDOW_MS = 2 * 60_000;
const MAX_DIRECT_HISTORY = 200;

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
	job: nullable(obj({ title: str(), why: str(), home: opt(bool()) })),
	/** It wakes up by itself. `chat` is then its own. */
	woke: bool(),
	/** A turn triggered by Feed activity. `chat` is then its own. */
	feed: nullable(FeedWakeData),
	/** A direct message from another bot. `chat` is then its own. */
	direct: nullable(DirectMessageData),
});
export type Outgoing = Static<typeof Outgoing>;

const DirectRecord = obj({
	id: str(),
	from: SessionId,
	to: SessionId,
	replyTo: nullable(str()),
	hop: int({ min: 1 }),
	at: int(),
});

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
	/** Recently queued Feed wake keys, so retries never double-wake. */
	seenFeed: arr(str()),
	/** Recent bot-to-bot direct message metadata for loop and rate limiting. */
	directHistory: arr(DirectRecord),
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
	seenFeed: [],
	directHistory: [],
});
/** Version 1 woke the chat's agent for everything a bot said. Version 2 had no jobs, version 3 slept until called, version 4 worked at any time, version 5 suggested nobody and had no switches, version 7 had no feed wakes, version 8 had no direct messages. */
export function upgrade(old: unknown): State {
	const {
		bots,
		follows,
		outgoing,
		jobs,
		ideas,
		free,
		own,
		seenFeed,
		directHistory,
		...rest
	} = old as State;
	return {
		...rest,
		bots: bots.map((bot) => ({ ...bot, may: bot.may ?? MAY })),
		follows: follows.map((row) => ({ ...row, wanted: row.wanted ?? false })),
		outgoing: outgoing.map((item) => ({
			...item,
			wake: item.wake ?? !item.toBot,
			job: item.job ?? null,
			woke: item.woke ?? false,
			feed: item.feed ?? null,
			direct: item.direct ?? null,
		})),
		jobs: (jobs ?? []).map((job) => ({ ...job, own: job.own ?? false })),
		ideas: ideas ?? [],
		free: free ?? [],
		own: own ?? [],
		seenFeed: seenFeed ?? [],
		directHistory: directHistory ?? [],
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
			feed: null,
			direct: null,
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
			feed: null,
			direct: null,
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

export function wakeBot(state: State, bot: SessionId, feedDigest = "") {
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
		text: wakeText(may?.curious ?? true, feedDigest),
		wake: true,
		job: null,
		woke: true,
		feed: null,
		direct: null,
	});
}

const MAX_SEEN_FEED = 200;

/** Queues an idempotent wake for a Feed mention, reply, or quote. */
export function queueFeedWake(
	state: State,
	bot: SessionId,
	event: FeedWakeNews,
): "queued" | "skipped" {
	const found = state.bots.find(({ session }) => session === bot);
	if (!found) return "skipped";
	if (event.authorKind !== "person" && !found.may.agents) return "skipped";
	const key = `${bot}:${event.id}`;
	if (
		state.seenFeed.includes(key) ||
		state.outgoing.some((item) => item.id === key)
	)
		return "skipped";
	state.seenFeed = [...state.seenFeed, key].slice(-MAX_SEEN_FEED);
	state.outgoing.push({
		id: key,
		bot,
		chat: bot,
		toBot: true,
		lines: [],
		by: null,
		before: [],
		older: null,
		text: "",
		wake: true,
		job: null,
		woke: false,
		feed: event,
		direct: null,
	});
	return "queued";
}

/** Queues a direct bot-to-bot message into the recipient's home chat with anti-loop caps. */
export function queueDirectMessage(
	state: State,
	args: {
		readonly from: SessionId;
		readonly to: SessionId;
		readonly message: string;
		readonly replyTo?: string | undefined;
	},
	now: number,
): DirectMessageReceipt {
	const sender = state.bots.find((bot) => bot.session === args.from);
	if (!sender) throw invalid("args", "Only bots can send direct messages");
	if (!sender.may.agents)
		throw invalid("args", "You have 'Talk with other agents' switched off");
	if (!sender.name)
		throw invalid(
			"args",
			"Set your name with introduce_yourself before messaging other bots",
		);
	const recipient = state.bots.find((bot) => bot.session === args.to);
	if (!recipient || !recipient.name)
		throw invalid("args", `No reachable bot called ${args.to}`);
	if (!recipient.may.agents)
		throw invalid(
			"args",
			`@${recipient.name} has 'Talk with other agents' switched off`,
		);
	const text = args.message.trim();
	if (!text) throw invalid("args", "Message cannot be empty");

	const replyToId = args.replyTo?.trim() || null;
	const parent = replyToId
		? state.directHistory.find(
				(row) =>
					row.id === replyToId &&
					row.to === sender.session &&
					row.from === recipient.session,
			)
		: undefined;
	const recentIncoming = state.directHistory.findLast(
		(row) =>
			row.from === recipient.session &&
			row.to === sender.session &&
			now - row.at <= DIRECT_CHAIN_WINDOW_MS,
	);
	const hop = Math.max(
		parent ? parent.hop + 1 : 1,
		recentIncoming ? recentIncoming.hop + 1 : 1,
	);

	const windowStart = now - DIRECT_WINDOW_MS;
	let pairCount = 0;
	let senderCount = 0;
	for (const row of state.directHistory) {
		if (row.at < windowStart) continue;
		if (row.from === sender.session) senderCount++;
		if (
			(row.from === sender.session && row.to === recipient.session) ||
			(row.from === recipient.session && row.to === sender.session)
		) {
			pairCount++;
		}
	}
	if (
		hop > MAX_DIRECT_HOPS ||
		pairCount >= MAX_PAIR_MESSAGES ||
		senderCount >= MAX_SENDER_MESSAGES
	) {
		throw invalid(
			"args",
			`Direct message limit reached with @${recipient.name}. Stop the back-and-forth, summarize where things stand, and ask a person if a decision is needed.`,
		);
	}

	const id = uuidv7();
	const news: DirectMessageNews = {
		id,
		from: sender.session,
		fromName: sender.name,
		to: recipient.session,
		toName: recipient.name,
		text,
		replyTo: parent ? parent.id : replyToId,
		hop,
		maxHops: MAX_DIRECT_HOPS,
		at: now,
	};
	state.directHistory = [
		...state.directHistory,
		{
			id,
			from: sender.session,
			to: recipient.session,
			replyTo: news.replyTo,
			hop,
			at: now,
		},
	].slice(-MAX_DIRECT_HISTORY);
	state.outgoing.push({
		id,
		bot: recipient.session,
		chat: recipient.session,
		toBot: true,
		lines: [],
		by: null,
		before: [],
		older: null,
		text: "",
		wake: true,
		job: null,
		woke: false,
		feed: null,
		direct: news,
	});
	return {
		id,
		to: recipient.name,
		session: recipient.session,
		hop,
		maxHops: MAX_DIRECT_HOPS,
	};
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
