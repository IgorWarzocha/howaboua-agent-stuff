import { timingSafeEqual } from "node:crypto";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { DiscaConfig } from "../config.ts";
import {
	ConnectorRejection,
	connectorCommand,
	type ConnectorCommand,
} from "./operations.ts";

const bodyLimit = 32 * 1024;

/** Only mounted on the resident's active Discord connection. Never logs caller data. */
export function openConnectorServer(
	settings: NonNullable<DiscaConfig["connector"]>,
	ready: () => boolean,
	dispatch: (op: ConnectorCommand) => Promise<object>,
	report: (message: string) => void,
): Promise<() => Promise<void>> {
	const { port, room, token } = settings;
	const auth = Buffer.from("Bearer " + token);
	const pending = new Set<Promise<void>>();
	let closing = false;
	const server = createServer(
		{ requestTimeout: 5000, headersTimeout: 5000 },
		(req, res) => {
			const task = handle(req, res).catch(() =>
				respond(res, 502, { code: "outcome_unknown" }),
			);
			pending.add(task);
			void task.finally(() => pending.delete(task));
		},
	);
	server.maxConnections = 32;
	server.maxRequestsPerSocket = 1;
	async function handle(req: IncomingMessage, res: ServerResponse) {
		const header = Buffer.from(req.headers.authorization ?? "");
		if (header.length !== auth.length || !timingSafeEqual(header, auth))
			return respond(res, 401, { code: "not_sent" });
		if (req.method !== "POST") return respond(res, 405, { code: "not_sent" });
		const size = Number(req.headers["content-length"]);
		if (
			!Number.isInteger(size) ||
			size < 1 ||
			size > bodyLimit ||
			req.headers["transfer-encoding"]
		)
			return respond(res, 400, { code: "not_sent" });
		const parts: Buffer[] = [];
		let total = 0;
		req.setTimeout(5000, () => req.destroy());
		for await (const piece of req) {
			const chunk = Buffer.from(piece);
			total += chunk.length;
			if (total > size) return respond(res, 413, { code: "not_sent" });
			parts.push(chunk);
		}
		req.setTimeout(0);
		let payload: unknown;
		try {
			payload = JSON.parse(Buffer.concat(parts).toString("utf8"));
		} catch {
			return respond(res, 400, { code: "not_sent" });
		}
		try {
			const op = connectorCommand(req.url ?? "", payload, room);
			if (!ready() || closing)
				return respond(res, 503, { code: "durable_offline" });
			const result = await dispatch(op);
			respond(res, 200, result);
		} catch (error) {
			if (error instanceof ConnectorRejection)
				return respond(res, error.status, { code: "not_sent" });
			respond(res, 502, { code: "outcome_unknown" });
		}
	}
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			server.off("error", reject);
			server.on("error", () =>
				report("The shared connection stopped taking requests."),
			);
			resolve(async () => {
				closing = true;
				const closed = new Promise<void>((done) => server.close(() => done()));
				await Promise.allSettled(pending);
				server.closeAllConnections();
				await closed;
			});
		});
	});
}

function respond(res: ServerResponse, status: number, body: object): void {
	if (res.destroyed || res.writableEnded) return;
	res.writeHead(status, {
		"Content-Type": "application/json",
		"Cache-Control": "no-store",
		Connection: "close",
	});
	res.end(JSON.stringify(body));
}
