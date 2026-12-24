// When somebody is usually around in a project, and when a bot there should wake up by itself. Functions on stored
// numbers. No names, no chats and nothing anybody said.
import {
	arr,
	bool,
	int,
	obj,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";

const HOUR = 3_600_000;
export const SLOT_MS = HOUR / 4;
const DAY_HOURS = 24;
const WEEK_HOURS = 7 * DAY_HOURS;
/** Quarter hours one hour of the week counts, eight weeks. Then both counts are halved, so old habits fade. */
const REMEMBERED = 32;
/** What the same hour on other days weighs, so the first week already says something. */
const OTHER_DAYS = 4;
/** Three days. Before that it knows too little to wait for anybody. */
const ENOUGH = 3 * DAY_HOURS * 4;
/** So what it did is there when they come. */
const AHEAD_MS = HOUR / 2;
const LONGEST_HOURS = 24;

/** Per hour of the week, on this machine's clock: quarter hours Roam was running, and those with somebody around. */
export const Rhythm = obj({
	project: str(),
	running: arr(int()),
	around: arr(int()),
});
export type Rhythm = Static<typeof Rhythm>;
export const noRhythm = (project: string): Rhythm => ({
	project,
	running: Array<number>(WEEK_HOURS).fill(0),
	around: Array<number>(WEEK_HOURS).fill(0),
});

export const Wake = obj({
	bot: SessionId,
	on: bool(),
	/** Hours between two wakes at least. */
	every: int(),
	/** When it last woke up, somebody last looked at its chat, and it last said something there by itself. */
	woke: int(),
	seen: int(),
	said: int(),
	/** Wakes in a row that found nothing. */
	quiet: int(),
});
export type Wake = Static<typeof Wake>;

const hourOf = (at: number) => {
	const date = new Date(at);
	return date.getDay() * DAY_HOURS + date.getHours();
};

/** A quarter hour is over. */
export function record(rhythm: Rhythm, at: number, around: boolean) {
	const hour = hourOf(at);
	rhythm.running[hour]! += 1;
	if (around) rhythm.around[hour]! += 1;
	if (rhythm.running[hour]! < REMEMBERED) return;
	rhythm.running[hour] = REMEMBERED / 2;
	rhythm.around[hour] = Math.round(rhythm.around[hour]! / 2);
}

const sum = (numbers: readonly number[]) =>
	numbers.reduce((all, one) => all + one, 0);

/** How likely somebody is around, from 0 to 1, for each hour of the week. */
function chances({ running, around }: Rhythm) {
	const daily = Array.from({ length: DAY_HOURS }, (_, hour) => {
		const same = (counts: readonly number[]) =>
			sum(counts.filter((_count, index) => index % DAY_HOURS === hour));
		return same(around) / Math.max(1, same(running));
	});
	return running.map(
		(count, hour) =>
			(around[hour]! + OTHER_DAYS * daily[hour % DAY_HOURS]!) /
			(count + OTHER_DAYS),
	);
}

/** The first time from `from` on when somebody usually comes, over a free weekend too. */
function usual(rhythm: Rhythm, from: number) {
	if (sum(rhythm.running) < ENOUGH) return from;
	const all = chances(rhythm);
	const often = Math.max(...all) / 2;
	for (let ahead = 0; often && ahead < WEEK_HOURS; ahead++) {
		const start = new Date(from + ahead * HOUR).setMinutes(0, 0, 0);
		if (all[hourOf(start)]! >= often) return Math.max(from, start - AHEAD_MS);
	}
	// Nobody came in weeks.
	return from + WEEK_HOURS * HOUR;
}

/** Nothing while it is switched off, or while nobody has read what it said last. */
export function wakesAt(wake: Wake, rhythm: Rhythm, around: boolean) {
	const { on, every, woke, seen, said, quiet } = wake;
	if (!on || said > seen) return;
	const hours = Math.min(every * 2 ** quiet, Math.max(every, LONGEST_HOURS));
	const free = Math.max(woke, seen) + hours * HOUR;
	return around ? free : usual(rhythm, free);
}
