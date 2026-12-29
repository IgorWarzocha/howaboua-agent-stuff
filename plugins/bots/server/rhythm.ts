// When a bot may work by itself: once people have left, and only as much as the project was used. Rough on purpose. Each
// project keeps one picture of a usual week that never grows. No history, no names, nothing anybody said.
import {
	arr,
	bool,
	int,
	obj,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { Hours } from "../contract.ts";

export const HOUR_MS = 3_600_000;
const WEEK_HOURS = 7 * 24;
/** So many weeks make up the usual one. After that a new week counts this much, and old habits fade within months. */
const WEEKS = 8;
/** How many weeks it is worth when somebody says when they are there. */
const WEEKS_SAID = 3;
/** A first week shorter than this goes on into the next. */
const FIRST_WEEK_HOURS = 4 * 24;
/** Hours without anybody before a bot starts, once it knows a usual week and before. */
const GONE = 1;
const GONE_UNKNOWN = 3;
/** How many of the next hours have to be quiet ones: to start, and to go on. */
const TO_START = 3;
const TO_GO_ON = 1;
/** An hour counts as one people use from this many percent on, or from a third of the project's best hour. */
const USED_HOUR = 15;
/** Hours of use that are worth a look, doubled by each look that found nothing, up to a full week of work. */
const WORTH = 2;
const WORTH_MOST = 40;

export const Use = obj({
	project: str(),
	/** The usual week: in how many percent of the weeks somebody used the project in that hour. */
	usual: arr(int()),
	/** How many weeks are in it, and the hours of the current one. */
	weeks: int(),
	week: arr(int()),
	/** When it started to count, and the last hour somebody was there, in hours since 1970. */
	since: int(),
	weekOf: int(),
	last: int(),
});
export type Use = Static<typeof Use>;

export const Wake = obj({
	bot: SessionId,
	on: bool(),
	/** When it last started by itself, and when its last turn after that ended. */
	woke: int(),
	ended: int(),
	/** It said something by itself that nobody has looked at. */
	unread: bool(),
	/** Hours the project was used since its last look. */
	used: int(),
	/** Goes up with every look that found nothing, down with every one that did. */
	idle: int(),
});
export type Wake = Static<typeof Wake>;

export const hourAt = (at: number) => Math.floor(at / HOUR_MS);
const weekAt = (hour: number) => Math.floor(hour / WEEK_HOURS);
/** Its place in the week, on this machine's clock. */
const placeOf = (hour: number) => {
	const date = new Date(hour * HOUR_MS);
	return date.getDay() * 24 + date.getHours();
};

export const noUse = (project: string, now: number): Use => ({
	project,
	usual: Array<number>(WEEK_HOURS).fill(0),
	weeks: 0,
	week: [],
	since: hourAt(now),
	weekOf: weekAt(hourAt(now)),
	last: hourAt(now),
});

/** Whether a week has ended that isn't in the usual one yet. */
export const isWeekOver = ({ weekOf, weeks, since }: Use, now: number) =>
	weekOf < weekAt(hourAt(now)) &&
	(weeks > 0 || hourAt(now) - since >= FIRST_WEEK_HOURS);

/** Blends the past week into the usual one and forgets it. */
export function endWeek(use: Use, now: number) {
	const weekOf = weekAt(hourAt(now));
	// Weeks nobody counted were weeks without anybody. A first one may have gone on into the next.
	const passed = use.weeks ? Math.min(WEEKS, weekOf - use.weekOf) : 1;
	for (let week = 0; week < passed; week++) {
		use.weeks = Math.min(WEEKS, use.weeks + 1);
		use.usual = use.usual.map((percent, place) =>
			Math.round(
				percent +
					((week === 0 && use.week.includes(place) ? 100 : 0) - percent) /
						use.weeks,
			),
		);
	}
	use.week = [];
	use.weekOf = weekOf;
}

/** Somebody used the project in these hours. Answers how many of them are news. */
export function note(use: Use, hours: readonly number[]) {
	const news = [...new Set(hours)].filter((hour) => hour > use.last);
	if (!news.length) return 0;
	use.last = Math.max(...news);
	use.week = [...new Set([...use.week, ...news.map(placeOf)])];
	return news.length;
}

/** A project that is new here may have weeks behind it already. `known`: how far back the hours say anything. */
export function lookBack(use: Use, hours: readonly number[], known: number) {
	const weeks = Math.min(WEEKS, Math.floor((use.since - known) / WEEK_HOURS));
	if (use.weeks || weeks < 1) return;
	const first = use.since - weeks * WEEK_HOURS;
	const count = Array<number>(WEEK_HOURS).fill(0);
	for (const hour of new Set(hours))
		if (hour >= first && hour < use.since) count[placeOf(hour)]! += 1;
	use.weeks = weeks;
	use.usual = count.map((times) =>
		Math.min(100, Math.round((times / weeks) * 100)),
	);
}

/** Somebody says when they use the project. It counts like some weeks, then what really happens takes over. */
export function startWith(use: Use, { days, from, to }: Hours) {
	const long = (to - from + 24) % 24 || 24;
	use.usual = Array<number>(WEEK_HOURS).fill(0);
	for (let day = 0; day < 7; day++) {
		const weekend = day % 6 === 0;
		if (days !== "everyDay" && weekend !== (days === "weekends")) continue;
		for (let hour = from; hour < from + long; hour++)
			use.usual[(day * 24 + hour) % WEEK_HOURS] = 100;
	}
	use.weeks = WEEKS_SAID;
}

/** Whether everybody has left for a good while. `free`: it was so until now, so it only ends shortly before they come. */
export function isFree(
	{ usual, weeks, last }: Use,
	free: boolean,
	now: number,
) {
	const gone = hourAt(now) - last;
	if (gone <= (weeks ? GONE : GONE_UNKNOWN)) return false;
	if (!weeks) return true;
	// One week says little about its days, so the same hour on the others counts like another one.
	const chances = usual.map((percent, place) => {
		const daily = usual.filter((_other, other) => other % 24 === place % 24);
		const mean = daily.reduce((all, one) => all + one, 0) / daily.length;
		return (percent * weeks + mean) / (weeks + 1);
	});
	const often = Math.max(USED_HOUR, Math.max(...chances) / 3);
	const ahead = free ? TO_GO_ON : TO_START;
	return Array.from({ length: ahead + 1 }, (_, hours) =>
		placeOf(hourAt(now) + hours),
	).every((place) => chances[place]! < often);
}

/** Whether the project was used enough since its last look. Not while people haven't read what it said then. */
export const isWorthIt = ({ on, unread, used, idle }: Wake) =>
	on && !unread && used >= Math.min(WORTH * 2 ** idle, WORTH_MOST);
