import type { IncomingHttpHeaders } from "node:http";
import { dirname, join } from "node:path";
import { listen } from "./loopback.ts";
import { configuration, type Config } from "./config.ts";
import { discord, signedWebhook } from "./discord.ts";
import { runInbox, type Connector } from "./inbox.ts";
import { Accounts, type Account } from "./pairing.ts";
import {
	equal,
	parse,
	object,
	Queue,
	snowflake,
	type Data,
	type Result,
} from "./protocol.ts";
import * as whatsapp from "./whatsapp.ts";

const sitePaths = new Set([
	"/read",
	"/reply",
	"/subscribe",
	"/unsubscribe",
	"/status",
]);
const wake: Connector = {
	event: "whatsapp.wake",
	retention: 1800,
	ingest: whatsapp.validate,
	eligible: whatsapp.eligible,
	send: whatsapp.send,
	validText: (text) =>
		text.length <= 4000 &&
		text.isWellFormed() &&
		!text.includes("\0") &&
		!text.includes("\x1e"),
};

export class Service {
	readonly config: Config;
	private readonly accounts?: Accounts;
	private readonly queues = Array.from({ length: 64 }, () => new Queue());
	private readonly legacy = new Queue();
	private readonly wakes = new Queue();
	constructor(config: Config) {
		this.config = config;
		if (config.bridgeKey) this.accounts = new Accounts(config);
	}

	private queue(id: string) {
		return this.queues[parseInt(id.slice(0, 2), 16) % this.queues.length];
	}

	private paired(
		accounts: Accounts,
		account: Account,
		path: string,
		data: Data,
	) {
		const connector = discord({ ...this.config.discord, ...account });
		return runInbox(
			accounts.path(account.id),
			connector,
			this.config.callbackHost,
			path,
			data,
		);
	}

	private whatsapp(path: string, data: Data) {
		const file = join(dirname(this.config.db), "whatsapp.sqlite");
		return this.wakes.run(() =>
			runInbox(file, wake, this.config.callbackHost, path, data),
		);
	}

	cleanup() {
		return this.whatsapp("/cleanup", {});
	}

	private internal(
		path: string,
		auth: string,
		raw: Buffer,
	): Promise<Result> | Result {
		const config = this.config,
			accounts = this.accounts;
		if (path === "/internal/whatsapp/wake" && config.wakeKey) {
			if (!equal(auth, "Bearer " + config.wakeKey)) return [401, {}];
			return this.whatsapp("/ingest", parse(raw));
		}
		if (!accounts || !equal(auth, "Bearer " + config.bridgeKey))
			return [401, {}];
		const data = parse(raw);
		const { discord_user_id: owner, pairing_id: id } = data;
		if (
			!snowflake(owner) ||
			typeof id !== "string" ||
			!/^[a-f0-9]{32}$/.test(id)
		)
			return [400, {}];
		if (path === "/internal/dot/pair")
			return accounts.pair(owner, id, data.label);
		if (path === "/internal/dot/revoke")
			return this.queue(id).run(() => accounts.revoke(owner, id));
		if (path !== "/internal/dot/deliver") return [404, {}];
		return this.queue(id).run<Result>(() => {
			const account = accounts.active(owner, id);
			if (!account) return [403, {}];
			return this.paired(accounts, account, "/ingest", object(data.payload));
		});
	}

	async handle(
		path: string,
		headers: IncomingHttpHeaders,
		raw: Buffer,
		internal = false,
	): Promise<Result> {
		try {
			const config = this.config,
				accounts = this.accounts;
			const auth = headers.authorization ?? "";
			if (internal) return await this.internal(path, auth, raw);
			path = path.replace(/^\/dot-relay(?=\/)/, "");
			if (path.startsWith("/whatsapp/") && config.wakeToken) {
				const route = path.slice("/whatsapp".length);
				if (!sitePaths.has(route)) return [404, {}];
				if (!equal(auth, "Bearer " + config.wakeToken)) return [401, {}];
				return await this.whatsapp(route, parse(raw));
			}
			if (path === "/claim" && accounts)
				return await accounts.claim(parse(raw));
			const action = path === "/dm" || path === "/recipients";
			const webhook = path === "/discord" && !!config.secret;
			if (!webhook && !action && !sitePaths.has(path)) return [404, {}];
			if (webhook || (config.token && equal(auth, "Bearer " + config.token))) {
				if (webhook && !signedWebhook(headers, raw, config.secret))
					return [401, {}];
				if (action) return [403, {}];
				return await this.legacy.run(() =>
					runInbox(
						config.db,
						discord(config.discord),
						config.callbackHost,
						webhook ? "/ingest" : path,
						parse(raw),
					),
				);
			}
			if (!accounts || !auth.startsWith("Bearer ")) return [401, {}];
			const token = auth.slice(7);
			const account = accounts.lookup(token);
			if (!account) return [401, {}];
			return await this.queue(account.id).run<Result>(() => {
				// Revocation may have completed while this request waited.
				const current = accounts.lookup(token);
				if (current?.id !== account.id) return [401, {}];
				const data = parse(raw);
				return action
					? accounts.action(current.id, path, data)
					: this.paired(accounts, current, path, data);
			});
		} catch (error) {
			return [
				error instanceof TypeError || error instanceof SyntaxError ? 400 : 502,
				{},
			];
		}
	}
}

if (process.argv[1] === import.meta.filename) {
	process.umask(0o077);
	const config = configuration(process.env);
	const app = new Service(config);
	listen(config.publicPort, (path, headers, raw) =>
		app.handle(path, headers, raw),
	);
	listen(config.internalPort, (path, headers, raw) =>
		app.handle(path, headers, raw, true),
	);
	if (config.wakeKey)
		setInterval(
			() =>
				void app
					.cleanup()
					.catch(() => console.error("WhatsApp retention cleanup failed")),
			60000,
		).unref();
}
