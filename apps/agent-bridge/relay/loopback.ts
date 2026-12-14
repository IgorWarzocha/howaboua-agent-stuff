import { createServer, type IncomingHttpHeaders } from "node:http";
import { buffer } from "node:stream/consumers";
import type { Result } from "./protocol.ts";

type Handler = (
	path: string,
	headers: IncomingHttpHeaders,
	raw: Buffer,
) => Promise<Result> | Result;

export function listen(port: number, handle: Handler, invalidStatus?: number) {
	return createServer({ requestTimeout: 10000 }, (req, res) => {
		const length = req.headers["content-length"] ?? "";
		if (req.method !== "POST") {
			res.writeHead(invalidStatus ?? 405).end();
			return;
		}
		if (!/^\d{1,7}$/.test(length) || Number(length) > 1048576) {
			res.writeHead(invalidStatus ?? 413).end();
			return;
		}
		void buffer(req)
			.then((raw) => handle(req.url ?? "", req.headers, raw))
			.then(([status, result]) => {
				if (status === 204) {
					res.writeHead(204, { "content-length": "0" }).end();
					return;
				}
				res
					.writeHead(status, {
						"content-type": "application/json",
						"cache-control": "no-store",
					})
					.end(JSON.stringify(result));
			})
			.catch(() => res.destroy());
	}).listen(port, "127.0.0.1");
}
