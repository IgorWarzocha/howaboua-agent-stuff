import type { Snapshot, Usage } from "./profile.ts";

export const integer = new Intl.NumberFormat().format;
const dollars = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	maximumFractionDigits: 0,
});
const cents = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
});
export function money(value: number, precise = false) {
	if (value > 0 && value < 0.01) return "<$0.01";
	return (precise || value < 100 ? cents : dollars).format(value);
}
export function compact(value: number) {
	if (value >= 1e9) return (value / 1e9).toFixed(2) + "B";
	if (value >= 1e6) return (value / 1e6).toFixed(1) + "M";
	if (value >= 1e3) return (value / 1e3).toFixed(1) + "K";
	return integer(value);
}
export function tokens(t: Usage) {
	return t.input + t.output + t.cacheRead + t.cacheWrite;
}
export function duration(ms: number) {
	if (!ms) return "—";
	const minutes = Math.round(ms / 60000);
	if (minutes < 60) return minutes ? minutes + "m" : "<1m";
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return hours + "h " + (minutes % 60) + "m";
	return Math.floor(hours / 24) + "d " + (hours % 24) + "h";
}
const dateOptions = {
	day: "numeric",
	month: "short",
	timeZone: "UTC",
} as const;
const month = new Intl.DateTimeFormat("en-GB", dateOptions);
const year = new Intl.DateTimeFormat("en-GB", {
	...dateOptions,
	year: "numeric",
});
export function date(value: number) {
	if (!value) return "—";
	return (
		new Date(value).getUTCFullYear() === new Date().getUTCFullYear()
			? month
			: year
	).format(value);
}
export function relative(value: number) {
	if (!value) return "—";
	const minutes = Math.floor((Date.now() - value) / 60000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return minutes + "m ago";
	if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
	return date(value);
}

export function modelName(value: string) {
	if (!value) return "Unattributed";
	return value
		.replace(/^gpt-/i, "GPT ")
		.replace(/-/g, " ")
		.replace(
			/\b(codex|claude|gemini|opus|sonnet|haiku|grok)\b/gi,
			(word) => word[0]!.toUpperCase() + word.slice(1),
		);
}

export type Model = Snapshot["models"][number];
export function ranking(data: Snapshot) {
	return {
		models: data.models.toSorted((a, b) => tokens(b) - tokens(a)),
		projects: data.projects.toSorted(
			(a, b) => b.sessions - a.sessions || b.tokens - a.tokens,
		),
		tools: data.tools.toSorted((a, b) => b.calls - a.calls),
	};
}
export type Ranking = ReturnType<typeof ranking>;
export const dayMs = 86400000;
export function streaks(days: Snapshot["days"]) {
	let current = 0,
		best = 0,
		previous = -Infinity;
	const today = Math.floor(Date.now() / dayMs);
	for (const { day } of days) {
		const at = Date.parse(day) / dayMs;
		if (at > today) continue;
		current = at === previous + 1 ? current + 1 : 1;
		previous = at;
		best = Math.max(current, best);
	}
	return { current: previous >= today - 1 ? current : 0, best };
}
