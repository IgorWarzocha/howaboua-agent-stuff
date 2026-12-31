// When a routine runs, as people and agents write it. Times of day are in the routine's own time zone.

export const EXAMPLES =
	"every 30m | every 2h | every 1d | daily 09:00 | weekdays 09:00 | mon,thu 17:30 | in 10m | at 2027-01-05T09:00 | on github:owner/repo#42";

const MINUTE = 60_000;
const SHORTEST = 5 * MINUTE;
const UNITS = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE } as const;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export type Schedule =
	| { readonly kind: "every"; readonly ms: number }
	| {
			readonly kind: "days";
			/** 1 is Monday. */
			readonly days: readonly number[];
			readonly time: string;
	  }
	| { readonly kind: "once"; readonly at: number }
	| { readonly kind: "event"; readonly pattern: string };

/** Whether a saved schedule string is an event trigger (`on <pattern>`). */
export function isEventSchedule(text: string): boolean {
	return /^on\s+\S+$/i.test(text.trim());
}

/** Exact or trailing-`*` prefix match against an `on <pattern>` schedule. */
export function matchesEventPattern(schedule: string, topic: string): boolean {
	const match = /^on\s+(\S+)$/i.exec(schedule.trim());
	if (!match?.[1]) return false;
	const pattern = match[1].toLowerCase();
	const target = topic.trim().toLowerCase();
	if (pattern.endsWith("*")) {
		return target.startsWith(pattern.slice(0, -1));
	}
	return target === pattern;
}

/** "in 10m" as the moment it means, so it stays the same however often it is read. */
export function settle(text: string, zone: string, now: number) {
	const ahead = /^in (\d+) ?(m|h|d|minutes?|hours?|days?)$/.exec(
		text.trim().toLowerCase(),
	);
	if (!ahead?.[2]) return text;
	const unit = UNITS[ahead[2].charAt(0) as keyof typeof UNITS];
	const at = Temporal.Instant.fromEpochMilliseconds(
		now + Number(ahead[1]) * unit,
	);
	return `at ${at.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "second" })}`;
}

export function parseSchedule(text: string, zone: string): Schedule {
	try {
		return parse(text, zone);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		throw new Error(unknown(text), { cause: error });
	}
}

const unknown = (text: string) =>
	`Unknown schedule "${text}". Write one of: ${EXAMPLES}`;

function parse(text: string, zone: string): Schedule {
	const written = text.trim().toLowerCase();
	const event = /^on\s+(\S+)$/.exec(written);
	if (event?.[1]) {
		const pattern = event[1];
		const star = pattern.indexOf("*");
		if (
			pattern.length > 120 ||
			(star !== -1 && star !== pattern.length - 1) ||
			!pattern.includes(":")
		) {
			throw new Error(
				'Event schedule must look like "on github:owner/repo#42" or "on github:owner/repo*"',
			);
		}
		return { kind: "event", pattern };
	}
	const every = /^every (?:(\d+) ?)?(m|h|d|minutes?|hours?|days?)$/.exec(
		written,
	);
	if (every?.[2]) {
		const unit = UNITS[every[2].charAt(0) as keyof typeof UNITS];
		const ms = Number(every[1] ?? 1) * unit;
		if (ms < SHORTEST) throw new Error("A routine runs every 5m at most");
		return { kind: "every", ms };
	}
	const days = /^([a-z]+(?:,[a-z]+)*) (\d{2}:\d{2})$/.exec(written);
	if (days?.[1] && days[2])
		return {
			kind: "days",
			days: parseDays(days[1]),
			time: Temporal.PlainTime.from(days[2]).toString().slice(0, 5),
		};
	const once = /^at (.+)$/i.exec(text.trim());
	if (once?.[1]) return { kind: "once", at: parseMoment(once[1], zone) };
	throw new Error(unknown(text));
}

function parseDays(names: string) {
	if (names === "daily") return [1, 2, 3, 4, 5, 6, 7];
	if (names === "weekdays") return [1, 2, 3, 4, 5];
	return names.split(",").map((name) => {
		const day = DAYS.findIndex((known) => known === name.slice(0, 3));
		if (day === -1) throw new Error(`Unknown day "${name}"`);
		return day + 1;
	});
}

function parseMoment(text: string, zone: string) {
	return /(?:z|[+-]\d{2}:?\d{2})$/i.test(text)
		? Temporal.Instant.from(text).epochMilliseconds
		: Temporal.PlainDateTime.from(text).toZonedDateTime(zone).epochMilliseconds;
}

/** The first run after `after`. Intervals count from `anchor`. Undefined: it never runs again. */
export function nextRun(
	schedule: Schedule,
	zone: string,
	after: number,
	anchor: number,
): number | undefined {
	switch (schedule.kind) {
		case "event":
			return undefined;
		case "once":
			return schedule.at > after ? schedule.at : undefined;
		case "every": {
			const passed = Math.floor((after - anchor) / schedule.ms);
			return anchor + (Math.max(0, passed) + 1) * schedule.ms;
		}
		case "days": {
			const today =
				Temporal.Instant.fromEpochMilliseconds(after).toZonedDateTimeISO(zone);
			for (let ahead = 0; ahead <= 7; ahead++) {
				const at = today
					.toPlainDate()
					.add({ days: ahead })
					.toZonedDateTime({ timeZone: zone, plainTime: schedule.time });
				if (
					at.epochMilliseconds > after &&
					schedule.days.includes(at.dayOfWeek)
				)
					return at.epochMilliseconds;
			}
			return undefined;
		}
	}
}
