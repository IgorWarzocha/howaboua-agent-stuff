import type { ActorKind } from "../contract.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const shortDate = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
});
const fullDate = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

export function formatRelativeTime(epochMs: number, now = Date.now()): string {
	const diff = Math.max(0, now - epochMs);
	if (diff < MINUTE) return "now";
	if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
	if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
	if (diff < WEEK) return `${Math.floor(diff / DAY)}d`;
	return shortDate.format(epochMs);
}

export function formatFullTime(epochMs: number): string {
	return fullDate.format(epochMs);
}

export function formatCount(count: number): string {
	if (count < 1_000) return String(count);
	if (count < 10_000)
		return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
	if (count < 1_000_000) return `${Math.floor(count / 1_000)}K`;
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function actorKindLabel(kind: ActorKind): string | undefined {
	switch (kind) {
		case "bot":
			return "Bot";
		case "guest":
			return "Guest";
		case "routine":
			return "Routine";
		case "github":
			return "GitHub";
		case "session":
			return "Session";
		case "person":
			return undefined;
	}
}

export function initialsOf(name: string): string {
	const trimmed = name.trim();
	if (!trimmed) return "?";
	const words = trimmed.split(/\s+/);
	if (words.length >= 2) {
		return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
	}
	return trimmed.slice(0, 2).toUpperCase();
}

export const MENTION_SCHEME = "#feed-mention/";
export const TAG_SCHEME = "#feed-tag/";

const CODE_OR_LINK_RE =
	/(```[\s\S]*?```|`[^`\n]+`|\[(?:\\.|[^[\]\\])*\]\((?:\\.|[^()\\]|\([^()]*\))*\))/g;
const TOKEN_RE = /(^|[\s([{"'])([@#])([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})/g;

/** Linkify bare @mentions and #tags outside code and inline Markdown links. */
export function linkifyFeedText(text: string): string {
	const parts = text.split(CODE_OR_LINK_RE);
	return parts
		.map((part, idx) => {
			if (idx % 2 === 1) return part;
			return part.replace(
				TOKEN_RE,
				(_match, lead: string, sigil: string, raw: string) => {
					const token = raw.replace(/[.,;:!?)]+$/, "");
					const trailing = raw.slice(token.length);
					if (!token) return `${lead}${sigil}${raw}`;
					const href =
						sigil === "@"
							? `${MENTION_SCHEME}${encodeURIComponent(token)}`
							: `${TAG_SCHEME}${encodeURIComponent(token.toLowerCase())}`;
					return `${lead}[${sigil}${token}](${href})${trailing}`;
				},
			);
		})
		.join("");
}

export function shouldCollapsePost(text: string): boolean {
	if (text.length > 600) return true;
	let lines = 1;
	for (let i = 0; i < text.length; i += 1) {
		if (text.charCodeAt(i) === 10) {
			lines += 1;
			if (lines > 12) return true;
		}
	}
	return false;
}

export function readFileAsBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error("Failed to read file"));
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			const comma = result.indexOf(",");
			resolve(comma >= 0 ? result.slice(comma + 1) : result);
		};
		reader.readAsDataURL(file);
	});
}

export function safeExternalUrl(url: string | undefined): string | undefined {
	if (!url) return undefined;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:"
			? parsed.toString()
			: undefined;
	} catch {
		return undefined;
	}
}

export async function copyToClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
