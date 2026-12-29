// What a bot has taken on. A job is never lost: while it is `working` the bot gets another turn, and when nothing moves
// any more it says so and waits for a person. Functions on the stored state, like `state.ts`.
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Job, JobChange } from "../contract.ts";
import {
	cut,
	jobTurn,
	NO_PROGRESS,
	STOPPED,
	TIME_IS_UP,
} from "../tool-copy.ts";
import type { State } from "./state.ts";

const KEEP_ENDED = 30;
const NOTE = 3_900;
const ended = ({ state }: Job) => state === "done" || state === "failed";

const mayGoOn = (state: State, { own, bot }: Job) =>
	!own || state.free.includes(bot);

/** Puts a job in front of its bot, in its own chat. Its own ideas wait until people have left. */
function push(state: State, job: Job, why: string) {
	if (!mayGoOn(state, job)) {
		job.note = cut(`${why}\n\n${job.note}`, NOTE);
		return;
	}
	if (job.own) state.own.push(job.bot);
	state.outgoing.push({
		id: uuidv7(),
		bot: job.bot,
		chat: job.bot,
		toBot: true,
		lines: [],
		by: null,
		before: [],
		older: null,
		text: jobTurn(job, why),
		wake: true,
		job: { title: job.title, why, home: job.from === null },
		woke: false,
		feed: null,
		direct: null,
	});
}

/** Tells the chat a job came from, unless the bot is answering there right now anyway. */
function report(state: State, job: Job) {
	const { bot, from, says, title } = job;
	if (!from || !says) return;
	if (state.work.some((work) => work.bot === bot && work.chat === from)) return;
	state.outgoing.push({
		id: uuidv7(),
		bot,
		chat: from,
		toBot: false,
		lines: [],
		by: null,
		before: [],
		older: null,
		text: `**${title}**\n\n${says}`,
		wake: false,
		job: null,
		woke: false,
		feed: null,
		direct: null,
	});
}

export function take(
	state: State,
	bot: SessionId,
	{ title, note }: { title: string; note: string },
	now: number,
): Job {
	const job: Job = {
		id: uuidv7().slice(-6),
		bot,
		title,
		state: "working",
		note,
		says: "",
		until: 0,
		from: state.work.find((work) => work.bot === bot)?.chat ?? null,
		question: "",
		request: "",
		own: state.own.includes(bot),
		made: now,
		at: now,
		run: 0,
		idle: 0,
	};
	state.jobs.push(job);
	return job;
}

/** Somebody gives it one with a button. */
export function give(
	state: State,
	bot: SessionId,
	what: { title: string; note: string },
	now: number,
) {
	const same = state.jobs.some(
		(job) => job.bot === bot && job.title === what.title && !ended(job),
	);
	if (same) return;
	const job = take(state, bot, what, now);
	Object.assign(job, { from: null, own: false });
	push(state, job, "");
}

const find = (state: State, bot: SessionId, id: string) =>
	state.jobs.find((job) => job.bot === bot && job.id === id);

export function change(
	state: State,
	bot: SessionId,
	{ id, ...next }: JobChange,
	now: number,
): Job | undefined {
	const job = find(state, bot, id);
	if (!job) return;
	const before = { ...job };
	// Somebody told it to go on, so it doesn't wait for the evening.
	if (next.state === "working" && !state.own.includes(bot)) job.own = false;
	const moved = next.state !== undefined && next.state !== job.state;
	Object.assign(job, {
		// What it said belonged to the state it left.
		...(moved ? { says: "", until: 0, question: "", request: "" } : {}),
		...next,
		...(moved && next.state === "waiting" ? { question: uuidv7() } : {}),
		at: now,
		idle: 0,
	});
	if (moved && (ended(job) || job.state === "waiting")) report(state, job);
	const old = state.jobs.filter((item) => item.bot === bot && ended(item));
	const drop = new Set(old.slice(0, -KEEP_ENDED));
	state.jobs = state.jobs.filter((item) => !drop.has(item));
	return before;
}

/** The bot's turn is over. A job it still works on gets the next one. */
export function turnEnded(
	state: State,
	bot: SessionId,
	{
		run,
		how,
		moved,
		error,
	}: {
		run: number;
		how: "answered" | "stopped" | "failed";
		moved: boolean;
		error: string;
	},
	now: number,
) {
	state.own = state.own.filter((item) => item !== bot);
	const open = state.jobs.filter(
		(job) => job.bot === bot && job.state === "working",
	);
	// The same end reported twice.
	if (open.some((job) => run && job.run >= run)) return;
	const halt = (job: Job, says: string) =>
		Object.assign(job, { state: "waiting", says, until: 0, at: now, idle: 0 });
	for (const job of open) {
		job.run = run;
		if (how === "stopped") halt(job, STOPPED);
		if (how === "failed") halt(job, error);
	}
	if (how === "answered") next(state, bot, moved, now);
}

/** Longest untouched first, one at a time. People's messages are already in front of it. */
function next(state: State, bot: SessionId, moved: boolean, now: number) {
	if (state.outgoing.some((item) => item.bot === bot && item.toBot)) return;
	const [job] = state.jobs
		.filter(
			(item) =>
				item.bot === bot && item.state === "working" && mayGoOn(state, item),
		)
		.toSorted((a, b) => a.at - b.at);
	if (!job) return;
	job.idle = moved ? 0 : job.idle + 1;
	job.at = now;
	if (job.idle > 1) {
		Object.assign(job, { state: "waiting", says: NO_PROGRESS, idle: 0 });
		report(state, job);
	} else push(state, job, "");
}

/** Nobody works on it although it says so, such as after a crash at the wrong moment. */
export const pickUp = (state: State, bot: SessionId, now: number) =>
	next(state, bot, true, now);

/** Who may work on their own ideas now. Those who just got the time go on where they stopped. */
export function setFree(state: State, free: readonly SessionId[], now: number) {
	const fresh = free.filter((bot) => !state.free.includes(bot));
	state.free = [...free];
	for (const bot of fresh)
		if (
			!state.own.includes(bot) &&
			!state.work.some((work) => work.bot === bot)
		)
			next(state, bot, true, now);
}

export function wakeUp(state: State, now: number) {
	for (const job of state.jobs)
		if (job.state === "sleeping" && job.until && job.until <= now) {
			const { says } = job;
			Object.assign(job, { state: "working", until: 0, says: "", at: now });
			push(state, job, says ? `${TIME_IS_UP} You wanted: ${says}` : TIME_IS_UP);
		}
}

export const nextWake = ({ jobs }: State) =>
	Math.min(
		...jobs.flatMap(({ state, until }) =>
			state === "sleeping" && until ? [until] : [],
		),
	);

/** The question is in the Inbox now. */
export function asked(state: State, question: string, request: string) {
	const job = state.jobs.find((item) => item.question === question);
	if (job) job.request = request;
}

/** Somebody answered in the Inbox. */
export function answer(
	state: State,
	question: string,
	text: string,
	now: number,
) {
	const job = state.jobs.find((item) => item.question === question);
	if (job?.state !== "waiting") return;
	const { says } = job;
	Object.assign(job, {
		state: "working",
		question: "",
		request: "",
		says: "",
		at: now,
	});
	push(state, job, `You asked: ${says}\nThe answer: ${text}`);
}

export function cancel(state: State, id: string) {
	state.jobs = state.jobs.filter((job) => job.id !== id);
}
