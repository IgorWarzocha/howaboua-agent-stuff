import { invalid } from "@earendil-works/pi-roam/v1";
import type { Schedule } from "./profile.ts";

export const defaults: Schedule = {
	enabled: false,
	time: "05:00",
	zone: "UTC",
};

export function clock({ time, zone }: Schedule) {
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
		throw invalid("args", "Use HH:MM");
	try {
		if (!zone || /^[+-]/.test(zone)) throw new RangeError();
		return new Intl.DateTimeFormat("sv-SE", {
			timeZone: zone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
	} catch {
		throw invalid("args", "Choose an IANA time zone");
	}
}

// A wall date, not elapsed hours: skip the repeated minute and catch up after a missed one.
export function due(schedule: Schedule, now: number) {
	const local = clock(schedule).format(now);
	const date = local.slice(0, 10);
	if (local.slice(-5) >= schedule.time) return date;
	return new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
}
