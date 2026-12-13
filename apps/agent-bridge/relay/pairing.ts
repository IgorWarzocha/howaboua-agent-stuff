import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Config } from "./config.ts";
import { localPost } from "./delivery.ts";
import { closeInbox } from "./inbox.ts";
import {
	now,
	object,
	Queue,
	snowflake,
	transaction,
	type Data,
	type Result,
} from "./protocol.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();
const valid = (value: unknown): value is string =>
	typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export type Account = { id: string; owner: string; label: string };
export class Accounts {
	private readonly folder: string;
	private readonly config: Config;
	private readonly db: DatabaseSync;
	private readonly writes = new Queue();
	constructor(config: Config) {
		this.config = config;
		const folder = join(dirname(config.db), "connections");
		this.folder = folder;
		mkdirSync(folder, { mode: 0o700, recursive: true });
		this.db = new DatabaseSync(join(folder, "accounts.sqlite"));
		this.db.exec(
			"CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,owner TEXT NOT NULL,label TEXT NOT NULL,code BLOB UNIQUE,expires INTEGER,token BLOB UNIQUE)",
		);
	}

	private async bridge(path: string, payload: Data): Promise<Result> {
		const { status, raw } = await localPost(
			this.config.activationPort,
			"/internal/dot" + path,
			this.config.bridgeKey,
			payload,
			10000,
		);
		if (status !== 200 && !(path === "/wake_words" && status === 400))
			return [status, {}];
		try {
			return [status, object(JSON.parse(raw))];
		} catch {
			return [502, {}];
		}
	}

	path(id: string) {
		return join(this.folder, id + ".sqlite");
	}

	lookup(token: string) {
		if (!valid(token)) return undefined;
		return this.db
			.prepare("SELECT id,owner,label FROM accounts WHERE token=?")
			.get(digest(token)) as Account | undefined;
	}

	active(owner: string, id: string) {
		return this.db
			.prepare(
				"SELECT id,owner,label FROM accounts WHERE owner=? AND id=? AND token IS NOT NULL",
			)
			.get(owner, id) as Account | undefined;
	}

	pair(owner: string, id: string, label: unknown): Promise<Result> {
		return this.writes.run<Result>(() => {
			if (typeof label !== "string" || !label || Array.from(label).length > 32)
				return [400, {}];
			const code = randomBytes(32).toString("hex");
			const time = now();
			this.db
				.prepare("DELETE FROM accounts WHERE token IS NULL AND expires<=?")
				.run(time);
			const result = this.db
				.prepare("INSERT OR IGNORE INTO accounts VALUES (?,?,?,?,?,NULL)")
				.run(id, owner, label, digest(code), time + 600);
			return result.changes ? [201, { code, expires_in: 600 }] : [409, {}];
		});
	}

	revoke(owner: string, id: string): Promise<Result> {
		return this.writes.run<Result>(() => {
			transaction(this.db, () => {
				const deleted = this.db
					.prepare("DELETE FROM accounts WHERE owner=? AND id=?")
					.run(owner, id);
				if (deleted.changes) {
					closeInbox(this.path(id));
					rmSync(this.path(id), { force: true });
				}
			});
			return [200, {}];
		});
	}

	claim({ code, token }: Data): Promise<Result> {
		return this.writes.run<Result>(async () => {
			if (
				!valid(code) ||
				!valid(token) ||
				code === token ||
				this.config.secrets.includes(token)
			)
				return [400, {}];
			// A separate connection keeps the new bearer invisible during bot activation.
			const db = new DatabaseSync(join(this.folder, "accounts.sqlite"));
			try {
				db.exec("BEGIN IMMEDIATE");
				const row = db
					.prepare("SELECT id,label FROM accounts WHERE code=? AND expires>?")
					.get(digest(code), now());
				if (!row) return [403, {}];
				const changed = db
					.prepare("UPDATE OR IGNORE accounts SET code=NULL,token=? WHERE id=?")
					.run(digest(token), row.id);
				if (!changed.changes) return [409, {}];
				const [status, data] = await this.bridge("/activate", {
					pairing_id: row.id,
				});
				if (status !== 200 || data.ok !== true)
					return [status === 404 || status === 409 ? status : 502, {}];
				db.exec("COMMIT");
				return [200, { ok: true, label: row.label }];
			} finally {
				// Closing rolls back every uncommitted claim, including transport failures.
				db.close();
			}
		});
	}

	async action(id: string, path: string, data: Data): Promise<Result> {
		if (path === "/discord/wake_words") {
			if ("pairing_id" in data) return [400, {}];
			return this.bridge("/wake_words", { ...data, pairing_id: id });
		}
		if (path === "/dm") {
			const { recipient_id, text, request_id } = data;
			if (
				Object.keys(data).length !== 3 ||
				!snowflake(recipient_id) ||
				typeof text !== "string" ||
				!text.trim() ||
				text.length > 1900 ||
				typeof request_id !== "string" ||
				!/^[A-Za-z0-9._:-]{1,128}$/.test(request_id)
			)
				return [400, {}];
		} else if (path !== "/recipients" || Object.keys(data).length)
			return [400, {}];
		const [status, body] = await this.bridge(path, { ...data, pairing_id: id });
		if (status !== 200)
			return [[400, 403, 404, 409, 429].includes(status) ? status : 502, {}];
		if (path === "/dm")
			return snowflake(body.id) ? [200, { id: body.id }] : [502, {}];
		if (!Array.isArray(body.recipients)) return [502, {}];
		const recipients = [];
		for (const row of body.recipients) {
			if (!row || !snowflake(row.id) || typeof row.username !== "string")
				return [502, {}];
			recipients.push({ id: row.id, username: row.username });
		}
		return [200, { recipients }];
	}
}
