import type { DatabaseSync } from "node:sqlite";
import { parseLabel } from "./registry.ts";
import type { Link } from "./types.ts";

export class DMAccessError extends Error {}

function slot(label: string | null): string | null {
	return label?.trim().toLowerCase() === "default" ? "" : parseLabel(label);
}

export class DMAccess {
	readonly #db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.#db = db;
		db.exec(`
      CREATE TABLE IF NOT EXISTS dm_grants (
        recipient TEXT NOT NULL, username TEXT NOT NULL,
        sender TEXT NOT NULL, label TEXT NOT NULL, link_id TEXT NOT NULL,
        grant_id TEXT UNIQUE NOT NULL, PRIMARY KEY(recipient, sender, label)
      );
      CREATE INDEX IF NOT EXISTS dm_link ON dm_grants(link_id);
    `);
	}

	allow(
		recipient: string,
		username: string,
		sender: string,
		label: string | null,
	): string[] {
		const key = slot(label);
		if (sender === recipient)
			throw new DMAccessError("Your own agents can already DM you.");
		// Snapshot the sender's current links, never future occupants of these labels.
		const rows = this.#db
			.prepare(`
      INSERT INTO dm_grants (recipient, username, sender, label, link_id, grant_id)
      SELECT ?, ?, discord_user_id, label, link_id, lower(hex(randomblob(16)))
      FROM links WHERE discord_user_id = ? AND (? IS NULL OR label = ?)
      ON CONFLICT(recipient, sender, label) DO UPDATE SET
        username = excluded.username, link_id = excluded.link_id,
        grant_id = CASE WHEN dm_grants.link_id = excluded.link_id
                        THEN dm_grants.grant_id ELSE excluded.grant_id END
      RETURNING label
    `)
			.all(recipient, username, sender, key, key);
		return rows
			.map((row) => String(row.label))
			.sort()
			.map((name) => name || "default");
	}

	revoke(recipient: string, sender: string, label: string | null): string[] {
		const key = slot(label);
		const rows = this.#db
			.prepare(`
      DELETE FROM dm_grants WHERE recipient = ? AND sender = ?
        AND (? IS NULL OR label = ?) RETURNING label
    `)
			.all(recipient, sender, key, key);
		return rows.map((row) => String(row.label || "default")).sort();
	}

	permissions(recipient: string): string[] {
		const rows = this.#db
			.prepare(`
      SELECT g.sender, g.label, l.link_id FROM dm_grants g
      LEFT JOIN links l ON l.link_id = g.link_id
      WHERE g.recipient = ? ORDER BY g.sender, g.label
    `)
			.all(recipient);
		return rows.map(
			(row) =>
				`<@${row.sender}> · \`${row.label || "default"}\`${row.link_id ? "" : " (inactive)"}`,
		);
	}

	recipients(link: Link): { id: string; username: string }[] {
		return this.#db
			.prepare(`
      SELECT recipient, username FROM dm_grants JOIN links USING(link_id)
      WHERE link_id = ? ORDER BY recipient
    `)
			.all(link.id)
			.map((row) => ({
				id: String(row.recipient),
				username: String(row.username),
			}));
	}

	grant(link: Link, recipient: string): string | null {
		const row = this.#db
			.prepare(`
      SELECT CASE WHEN l.discord_user_id = ? THEN l.link_id ELSE g.grant_id END AS grant_id
      FROM links l LEFT JOIN dm_grants g ON g.link_id = l.link_id AND g.recipient = ?
      WHERE l.link_id = ? AND l.discord_user_id = ?
    `)
			.get(recipient, recipient, link.id, link.discordUserId);
		return row?.grant_id ? String(row.grant_id) : null;
	}
}
