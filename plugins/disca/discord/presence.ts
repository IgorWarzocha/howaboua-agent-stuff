import type { DatabaseSync } from "node:sqlite";
import type { DiscaConfig } from "./config.ts";

export const DISCORD_PRESENCE_STATUSES = ["online", "idle", "dnd"] as const;
export const DISCORD_STATUS_TYPES = [
	"Custom",
	"Playing",
	"Watching",
	"Listening",
	"Competing",
] as const;

export const MAX_STATUS_LENGTH = 128;

export type DiscordPresence = {
	text: string;
	type: (typeof DISCORD_STATUS_TYPES)[number];
	status: (typeof DISCORD_PRESENCE_STATUSES)[number];
};
export type DiscordPresenceUpdate = Partial<DiscordPresence> & {
	reset?: boolean;
};
type PresenceDefaults = Pick<
	DiscaConfig,
	"discordStatusText" | "discordStatusType"
>;

export const NAPPING_PRESENCE: DiscordPresence = {
	text: "Napping 💤",
	type: "Custom",
	status: "idle",
};

const PRESENCE_KEY = "presence_v1";

export function defaultAwakePresence(
	config: PresenceDefaults,
): DiscordPresence {
	return {
		text: config.discordStatusText,
		type: config.discordStatusType,
		status: "online",
	};
}

function readSavedPresence(db: DatabaseSync): DiscordPresence | undefined {
	const raw = db
		.prepare("SELECT value FROM disca_discord_settings WHERE key = ?")
		.get(PRESENCE_KEY)?.["value"];
	if (typeof raw !== "string") return undefined;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
			return undefined;
		if (!("text" in parsed && "type" in parsed && "status" in parsed))
			return undefined;
		const { text } = parsed;
		if (
			typeof text !== "string" ||
			!text.trim() ||
			text.length > MAX_STATUS_LENGTH
		)
			return undefined;
		const type = DISCORD_STATUS_TYPES.find((value) => value === parsed.type);
		const status = DISCORD_PRESENCE_STATUSES.find(
			(value) => value === parsed.status,
		);
		if (type && status) return { text: text.trim(), type, status };
	} catch {
		return undefined;
	}
}

export function resolveAwakePresence(
	db: DatabaseSync,
	config: PresenceDefaults,
): DiscordPresence {
	return readSavedPresence(db) ?? defaultAwakePresence(config);
}

export function updateSavedPresence(
	db: DatabaseSync,
	config: PresenceDefaults,
	input: DiscordPresenceUpdate,
): DiscordPresence {
	if (input.reset) {
		db.prepare("DELETE FROM disca_discord_settings WHERE key = ?").run(
			PRESENCE_KEY,
		);
		return defaultAwakePresence(config);
	}
	const current = resolveAwakePresence(db, config);
	const hasChange =
		input.text !== undefined ||
		input.type !== undefined ||
		input.status !== undefined;
	if (!hasChange) return current;
	const text = input.text !== undefined ? input.text.trim() : current.text;
	if (!text || text.length > MAX_STATUS_LENGTH) {
		throw new Error(
			`Discord status text must be between 1 and ${MAX_STATUS_LENGTH} characters.`,
		);
	}
	const type =
		input.type ?? (input.text !== undefined ? "Custom" : current.type);
	const status = input.status ?? current.status;
	const next: DiscordPresence = { text, type, status };
	db.prepare(
		"INSERT INTO disca_discord_settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
	).run(PRESENCE_KEY, JSON.stringify(next));
	return next;
}
