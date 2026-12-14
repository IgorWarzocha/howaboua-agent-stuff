import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { logLine, RAW_BODY_LIMIT, type CallbackService } from "./replies.ts";
import { ROOM_PATHS, type RoomService } from "./rooms.ts";
import type { HttpResult } from "./types.ts";

export type Handler = (
	path: string,
	raw: Buffer,
	authorization: string,
) => Promise<HttpResult>;
export type CloseServer = () => Promise<void>;

function failure(status: number, error: string): HttpResult {
	return {
		status,
		body: { error },
		route: "unknown",
		userId: "",
		channelId: "",
	};
}

// Activation is deliberately not part of this router. Its listener is loopback only.
export function publicRoutes(
	callbacks: CallbackService | null,
	rooms: RoomService | null,
	direct?: Handler,
	wakeWords?: Handler,
): Handler {
	return async (path, raw, authorization) => {
		if (path === "/wake_words")
			return wakeWords
				? wakeWords(path, raw, authorization)
				: failure(404, "not found");
		if (path === "/recipients" || path === "/dm") {
			if (!direct) return failure(404, "not found");
			if (!authorization) return failure(401, "bearer authorization required");
			return direct(path, raw, authorization);
		}
		if (rooms && ROOM_PATHS.has(path))
			return rooms.handle(path, raw, authorization);
		return callbacks ? callbacks.handle(path, raw) : failure(404, "not found");
	};
}

async function dispatch(
	req: IncomingMessage,
	handle: Handler,
): Promise<HttpResult> {
	if (req.method !== "POST") return failure(404, "not found");
	if (req.headers["transfer-encoding"])
		return failure(400, "transfer encoding not supported");
	const length = req.headers["content-length"];
	if (!length || !/^\d+$/.test(length)) return failure(411, "length required");
	const size = Number(length);
	if (size > RAW_BODY_LIMIT) return failure(413, "body too large");

	const chunks: Buffer[] = [];
	let received = 0;
	req.setTimeout(5000, () => req.destroy());
	for await (const piece of req) {
		const chunk = Buffer.from(piece);
		received += chunk.length;
		if (received > size) return failure(400, "invalid request length");
		chunks.push(chunk);
	}
	req.setTimeout(0);
	if (!req.complete || received !== size)
		return failure(400, "incomplete body");
	const credentials = req.headersDistinct.authorization;
	return handle(
		req.url ?? "",
		Buffer.concat(chunks),
		credentials?.length === 1 ? credentials[0] : "",
	);
}

function respond(res: ServerResponse, result: HttpResult) {
	if (res.destroyed || res.writableEnded) return;
	const body = Buffer.from(JSON.stringify(result.body));
	res.writeHead(result.status, {
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": body.length,
		"Cache-Control": "no-store",
		Connection: "close",
		...(result.status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
	});
	res.end(body);
}

// Never log the path (callback bearer), headers, body, or provider exception.
export function listen(
	host: string,
	port: number,
	handle: Handler,
): Promise<CloseServer> {
	const pending = new Set<Promise<void>>();
	const server = createServer(
		{ headersTimeout: 5000, requestTimeout: 5000 },
		(req, res) => {
			const task = dispatch(req, handle)
				.then((result) => {
					respond(res, result);
					console.info(
						logLine(result, Number(req.headers["content-length"]) || 0),
					);
				})
				.catch(() => {
					respond(res, failure(500, "bridge request failed"));
					console.error("Bridge HTTP request failed.");
				});
			pending.add(task);
			void task.finally(() => pending.delete(task));
		},
	);
	server.maxConnections = 32;
	server.maxRequestsPerSocket = 1;
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => {
			server.off("error", reject);
			server.on("error", () => console.error("Bridge HTTP listener failed."));
			resolve(async () => {
				const closed = new Promise<void>((done) => server.close(() => done()));
				await Promise.allSettled(pending);
				server.closeAllConnections();
				await closed;
			});
		});
	});
}
