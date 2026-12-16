import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { type Event, watchConfiguration, Watches } from "./github-watches.ts";
import { closeInbox, openInbox, runInbox } from "./inbox.ts";
import { listen } from "./loopback.ts";
import {
	type Data,
	equal,
	field,
	object,
	parse,
	Queue,
	record,
} from "./protocol.ts";

function timestamp(value: string) {
	const time = Date.parse(value);
	if (
		!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
			value,
		) ||
		!Number.isFinite(time)
	)
		throw new TypeError("Expected an ISO timestamp with timezone");
	return time;
}

function notifications(event: Event, watches: Watches, ignore: Set<string>) {
	function allowed(user: unknown) {
		if (!record(user) || user.type !== "User") return false;
		const login = field(user, "login").toLowerCase();
		return !login.endsWith("[bot]") && !ignore.has(login);
	}

	const comments = event === "issue_comment";
	return {
		event: comments
			? ("github.issue_comment_created" as const)
			: ("github.issue_opened" as const),
		ingest(data: Data) {
			if (data.action !== (comments ? "created" : "opened")) return null;
			const repo = field(object(data.repository), "full_name");
			const issue = object(data.issue);
			if ("pull_request" in issue) return null;
			const item = comments ? object(data.comment) : issue;
			if (!allowed(item.user) || !allowed(data.sender)) return null;
			const stamp = field(item, "created_at");
			if (!watches.accepts(repo, event, timestamp(stamp))) return null;
			const id =
				repo +
				"#" +
				positive(issue.number) +
				(comments ? ":" + positive(item.id) : "");
			return { id, stamp };
		},
	};
}

function positive(value: unknown) {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
		throw new TypeError("Invalid GitHub identifier");
	return value;
}

export function githubConfiguration(env: NodeJS.ProcessEnv) {
	const token = field(env, "DOT_GITHUB_TOKEN");
	const inline = env.GITHUB_SECRET?.trim();
	if (inline && env.GITHUB_SECRET_FILE)
		throw new Error("Set GITHUB_SECRET or GITHUB_SECRET_FILE, not both.");
	const secret =
		inline || readFileSync(field(env, "GITHUB_SECRET_FILE"), "utf8").trim();
	const management = field(env, "GITHUB_MANAGEMENT_TOKEN");
	const secrets = [token, secret, management];
	if (
		secrets.some((value) => value.length < 32) ||
		new Set(secrets).size !== secrets.length
	)
		throw new Error("Use distinct secrets of at least 32 characters");
	const comments = env.GITHUB_COMMENTS === "1";
	const since = timestamp(field(env, "GITHUB_SINCE"));
	const ignore = new Set(
		(env.GITHUB_IGNORE ?? "")
			.toLowerCase()
			.split(",")
			.map((login) => login.trim()),
	);
	const db = field(env, "GITHUB_DB");
	if (!isAbsolute(db))
		throw new Error("Use an absolute private GITHUB_DB path");
	const port = Number(env.GITHUB_PORT ?? 8798);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("Invalid GITHUB_PORT");
	const host = env.DOT_CALLBACK_HOST ?? "connectors.api.openai.com";
	return {
		token,
		secret,
		management,
		comments,
		since,
		ignore,
		db,
		port,
		host,
		watch: watchConfiguration(env),
	};
}

export function github(env: NodeJS.ProcessEnv) {
	const {
		token,
		secret,
		management,
		comments,
		since,
		ignore,
		db,
		port,
		host,
		watch,
	} = githubConfiguration(env);
	mkdirSync(dirname(db), { recursive: true, mode: 0o700 });
	const queue = new Queue();
	const sharedDb = openInbox(db, false);
	const watches = new Watches(sharedDb, watch, since, comments);
	function inbox(
		event: Event,
		path: string,
		data: Data,
		current?: () => boolean,
	) {
		return queue.run(() => {
			if (current && !current()) throw new Error("Watch changed");
			return runInbox(
				event === "issues" ? db : db + ".comments",
				notifications(event, watches, ignore),
				host,
				path,
				data,
			);
		});
	}
	const server = listen(port, async (path, headers, raw) => {
		try {
			path = path.replace(/^\/github-dot(?=\/)/, "");
			const auth = headers.authorization ?? "";
			if (path === "/watches") {
				if (!equal(auth, "Bearer " + management)) return [401, {}];
				return watches.manage(parse(raw));
			}
			if (path === "/issues") {
				const signature = headers["x-hub-signature-256"];
				const digest = createHmac("sha256", secret).update(raw).digest("hex");
				if (
					typeof signature !== "string" ||
					!equal(signature, "sha256=" + digest)
				)
					return [401, {}];
				const event = headers["x-github-event"];
				if (event !== "issues" && !(comments && event === "issue_comment"))
					return [202, {}];
				return await inbox(event, "/ingest", parse(raw));
			}
			const route = /^\/(comments\/)?(subscribe|unsubscribe|status)$/.exec(
				path,
			);
			if (!route || (route[1] && !comments)) return [404, {}];
			if (!equal(auth, "Bearer " + token)) return [401, {}];
			return await inbox(
				route[1] ? "issue_comment" : "issues",
				"/" + route[2],
				parse(raw),
			);
		} catch (error) {
			return [
				error instanceof TypeError || error instanceof SyntaxError ? 400 : 502,
				{},
			];
		}
	});
	const stop = watches.start(async (event, data, current) => {
		const [status] = await inbox(event, "/ingest", data, current);
		if (status >= 300) throw new Error("Delivery incomplete");
	});
	server.once("close", () => {
		stop();
		closeInbox(db);
		if (comments) closeInbox(db + ".comments");
	});
	return server;
}

if (process.argv[1] === import.meta.filename) {
	process.umask(0o077);
	github(process.env);
}
