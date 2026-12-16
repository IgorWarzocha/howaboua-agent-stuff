import { mkdirSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { dirname, isAbsolute } from "node:path";
import { runInbox } from "./inbox.ts";
import { listen } from "./loopback.ts";
import {
	type Data,
	equal,
	field,
	parse,
	Queue,
	type Result,
} from "./protocol.ts";

const outcomes = new Set([
	"completed",
	"blocked",
	"failed",
	"disconnected",
	"recovered",
]);
const transition = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function ingest(data: Data) {
	const id = field(data, "id");
	const outcome = field(data, "outcome");
	const key = field(data, "key");
	if (
		!transition.test(key) ||
		!/^(job|watch)-[0-9a-f]{32}$/.test(id) ||
		!(
			outcomes.has(outcome) ||
			(outcome === "user_message" && id.startsWith("job-"))
		)
	)
		throw new TypeError("Invalid Herdr transition");
	return { id: key, stamp: new Date().toISOString(), payload: { id, outcome } };
}

export function herdr(env: NodeJS.ProcessEnv) {
	const token = field(env, "DOT_HERDR_TOKEN");
	const eventsToken = field(env, "HERDR_EVENTS_TOKEN");
	if (
		token === eventsToken ||
		[token, eventsToken].some((value) => !/^[!-~]{32,}$/.test(value))
	)
		throw new Error(
			"Use distinct secrets of at least 32 printable ASCII characters",
		);
	const port = Number(env.HERDR_PORT ?? 8801);
	const ingestPort = Number(env.HERDR_INGEST_PORT ?? 8802);
	if (
		port === ingestPort ||
		[port, ingestPort].some((p) => !Number.isInteger(p) || p < 1 || p > 65535)
	)
		throw new Error("Specify two distinct TCP ports");
	const db = field(env, "HERDR_DB");
	if (!isAbsolute(db)) throw new Error("Use an absolute private HERDR_DB path");
	mkdirSync(dirname(db), { recursive: true, mode: 0o700 });
	const host = env.DOT_CALLBACK_HOST ?? "connectors.api.openai.com";
	const queue = new Queue();
	const connector = { event: "herdr.activity", ingest } as const;

	async function handle(
		path: string,
		headers: IncomingHttpHeaders,
		raw: Buffer,
	): Promise<Result> {
		const internal = path === "/ingest";
		if (
			!equal(
				headers.authorization ?? "",
				"Bearer " + (internal ? eventsToken : token),
			)
		)
			return [401, {}];
		try {
			const data = parse(raw);
			if (internal) {
				if (Object.keys(data).length !== 2) return [400, {}];
				data.key = headers["idempotency-key"];
			}
			return await queue.run(() => runInbox(db, connector, host, path, data));
		} catch (error) {
			return [
				error instanceof TypeError || error instanceof SyntaxError ? 400 : 502,
				{},
			];
		}
	}

	const plugin = listen(port, (path, headers, raw) => {
		const route = /^(?:\/herdr-dot)?\/(subscribe|unsubscribe|status)$/.exec(
			path,
		);
		return route ? handle("/" + route[1], headers, raw) : [404, {}];
	});
	const events = listen(ingestPort, (path, headers, raw) =>
		path === "/ingest" ? handle(path, headers, raw) : [404, {}],
	);
	return { plugin, events };
}

if (process.argv[1] === import.meta.filename) {
	process.umask(0o077);
	herdr(process.env);
}
