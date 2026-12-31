import type { DatabaseSync } from "node:sqlite";
import type { DiscordInboundTurn, DiscordNapWake } from "../contracts.ts";
import type { DiscordOutputBlock } from "../delivery/output.ts";
import type { DiscordMessageJournal } from "./message-journal.ts";

export interface DiscordTurn {
	requestId: string;
	channelId: string;
	audience: DiscordInboundTurn["audience"];
	cause: DiscordInboundTurn["cause"];
	prompt: string;
	/** New session continuation, not a legacy synthetic input. */
	sessionWake?: true;
	napWake?: DiscordNapWake;
}

type RouteScope = Pick<DiscordTurn, "channelId" | "audience">;

/** Persist the claimed request, its authority, and its resumable output. The inbox owns cross-store transactions. */
export class DiscordTurnStore {
	private readonly db: DatabaseSync;
	private readonly messages: DiscordMessageJournal;
	private readonly ownerId: string | undefined;

	constructor(
		db: DatabaseSync,
		messages: DiscordMessageJournal,
		ownerId: string | undefined,
	) {
		this.db = db;
		this.messages = messages;
		this.ownerId = ownerId;
	}

	active(): DiscordTurn | undefined {
		const row = this.db
			.prepare(
				"SELECT request, channel, audience, cause, prompt FROM disca_discord_turns WHERE prompt IS NOT NULL",
			)
			.get();
		if (!row) return undefined;
		return {
			requestId: requiredString(row["request"]),
			channelId: requiredString(row["channel"]),
			audience: audience(row["audience"]),
			cause: row["cause"] === "ambient" ? "ambient" : "directed",
			prompt: requiredString(row["prompt"]),
			...(this.messages.boundary(requiredString(row["request"])) !== undefined
				? { sessionWake: true as const }
				: {}),
		};
	}

	scope(requestId: string): RouteScope | undefined {
		const row = this.db
			.prepare(
				"SELECT channel, audience FROM disca_discord_turns WHERE request = ?",
			)
			.get(requestId);
		return row
			? {
					channelId: requiredString(row["channel"]),
					audience: audience(row["audience"]),
				}
			: undefined;
	}

	/** Mixed input is not sole owner instruction, and an ambient wake cannot authorize lifecycle changes. */
	activeOwnerDirected(): boolean {
		if (!this.ownerId) return false;
		return (
			this.db
				.prepare(`SELECT 1 FROM disca_discord_events WHERE state = 'active'
      GROUP BY batch HAVING min(actor = 'owner' AND cause = 'directed'
        AND coalesce(json_extract(body, '$.actorId'), '') = ?) = 1`)
				.get(this.ownerId) !== undefined
		);
	}

	activeTrigger():
		| Pick<
				DiscordInboundTurn,
				"channelId" | "channelLabel" | "audience" | "replyToMessageId"
		  >
		| undefined {
		const row = this.db
			.prepare(`SELECT body FROM disca_discord_events
      WHERE state = 'active' AND body IS NOT NULL ORDER BY seq DESC LIMIT 1`)
			.get();
		if (typeof row?.["body"] !== "string") return undefined;
		const turn = JSON.parse(row["body"]) as DiscordInboundTurn;
		return {
			channelId: turn.channelId,
			channelLabel: turn.channelLabel,
			audience: turn.audience,
			replyToMessageId: turn.replyToMessageId,
		};
	}

	ownerPostSource(
		requestId: string,
		channelId: string,
		messageId: string,
	): string | undefined {
		if (!this.activeOwnerDm(requestId)) return;
		const row = this.db
			.prepare(`SELECT json_extract(body, '$.ownerDmText') AS text
			FROM disca_discord_events WHERE batch = ? AND channel = ? AND id = ? AND state = 'active'`)
			.get(requestId, channelId, messageId);
		return typeof row?.["text"] === "string" ? row["text"] : undefined;
	}

	/** Require matching owner provenance on every event in this exact active DM batch. */
	activeOwnerDm(requestId: string): boolean {
		if (!this.ownerId) return false;
		return (
			this.db
				.prepare(`SELECT 1 FROM disca_discord_turns JOIN disca_discord_events ON disca_discord_events.batch = disca_discord_turns.request
      WHERE disca_discord_turns.request = ? AND disca_discord_turns.prompt IS NOT NULL AND disca_discord_turns.final IS NULL
        AND disca_discord_turns.audience = 'dm' AND disca_discord_turns.cause = 'directed' AND disca_discord_events.state = 'active'
      GROUP BY disca_discord_turns.request HAVING min(disca_discord_events.actor = 'owner' AND disca_discord_events.cause = 'directed'
        AND coalesce(json_extract(disca_discord_events.body, '$.audience'), '') = 'dm'
        AND coalesce(json_extract(disca_discord_events.body, '$.actorId'), '') = ?) = 1`)
				.get(requestId, this.ownerId) !== undefined
		);
	}

	lastScope(): RouteScope | undefined {
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'last_request'",
			)
			.get()?.["value"];
		return typeof value === "string" ? this.scope(value) : undefined;
	}

	activate(turn: DiscordTurn): void {
		const { requestId, channelId, audience, cause, prompt } = turn;
		this.db
			.prepare(
				"INSERT INTO disca_discord_turns (request, channel, audience, cause, prompt) VALUES (?, ?, ?, ?, ?)",
			)
			.run(requestId, channelId, audience, cause, prompt);
		this.db
			.prepare(
				"INSERT INTO disca_discord_settings VALUES ('last_request', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
			)
			.run(requestId);
	}

	clearOutput(requestId: string): void {
		this.db
			.prepare(
				"UPDATE disca_discord_turns SET prompt = NULL, final = NULL WHERE request = ?",
			)
			.run(requestId);
		this.db
			.prepare(
				"DELETE FROM disca_discord_intermediate_output WHERE request = ?",
			)
			.run(requestId);
	}

	terminalHold(): string | undefined {
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'terminal_hold'",
			)
			.get()?.["value"];
		return typeof value === "string" ? value : undefined;
	}

	retainTerminalHold(requestId: string): void {
		this.db
			.prepare(
				"INSERT INTO disca_discord_settings VALUES ('terminal_hold', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
			)
			.run(requestId);
	}

	get lastDiscardedRequestId(): string | undefined {
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'last_discard'",
			)
			.get()?.["value"];
		return typeof value === "string" ? value : undefined;
	}

	recordDiscard(requestId: string): void {
		this.db
			.prepare("DELETE FROM disca_discord_settings WHERE key = 'terminal_hold'")
			.run();
		this.db
			.prepare(
				"INSERT INTO disca_discord_settings VALUES ('last_discard', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
			)
			.run(requestId);
	}

	final(
		requestId: string,
	):
		| { blocks: DiscordOutputBlock[]; entryKey: string; waitStartedAt: number }
		| undefined {
		const row = this.db
			.prepare(
				"SELECT final, final_key, wait_started FROM disca_discord_turns WHERE request = ?",
			)
			.get(requestId);
		return typeof row?.["final"] === "string" &&
			typeof row["wait_started"] === "number"
			? {
					blocks: JSON.parse(row["final"]) as DiscordOutputBlock[],
					entryKey: requiredString(row["final_key"]),
					waitStartedAt: row["wait_started"],
				}
			: undefined;
	}

	retainIntermediate(
		requestId: string,
		entryKey: string,
		blocks: readonly DiscordOutputBlock[],
	): void {
		if (blocks.length === 0) return;
		this.db
			.prepare(
				"INSERT OR IGNORE INTO disca_discord_intermediate_output (request, entry, blocks) VALUES (?, ?, ?)",
			)
			.run(requestId, entryKey, JSON.stringify(blocks));
	}

	pendingIntermediate(
		requestId: string,
	): { entryKey: string; blocks: DiscordOutputBlock[] }[] {
		return this.db
			.prepare(
				"SELECT entry, blocks FROM disca_discord_intermediate_output WHERE request = ? ORDER BY seq",
			)
			.all(requestId)
			.map((row) => ({
				entryKey: requiredString(row["entry"]),
				blocks: JSON.parse(
					requiredString(row["blocks"]),
				) as DiscordOutputBlock[],
			}));
	}

	clearIntermediate(requestId: string, entryKey: string): void {
		this.db
			.prepare(
				"DELETE FROM disca_discord_intermediate_output WHERE request = ? AND entry = ?",
			)
			.run(requestId, entryKey);
	}

	saveFinal(
		requestId: string,
		blocks: DiscordOutputBlock[],
		entryKey: string,
		waitStartedAt: number,
	): void {
		this.db
			.prepare(
				"UPDATE disca_discord_turns SET final = ?, final_key = ?, wait_started = ? WHERE request = ? AND final IS NULL",
			)
			.run(JSON.stringify(blocks), entryKey, waitStartedAt, requestId);
	}
}

function requiredString(value: unknown): string {
	if (typeof value !== "string")
		throw new Error("Invalid persisted Discord route or turn.");
	return value;
}

function audience(value: unknown): DiscordTurn["audience"] {
	if (value === "room" || value === "dm") return value;
	throw new Error("Invalid persisted Discord audience.");
}
