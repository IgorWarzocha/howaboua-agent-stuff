// Pages for a browser on this machine only.
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export const LOOPBACK = "127.0.0.1";
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

export const HEADERS = {
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"x-content-type-options": "nosniff",
};

export async function listen(
	handle: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly origin: string }> {
	const server = createServer((request, response) => {
		const { port } = server.address() as AddressInfo;
		// A name that resolves here by a trick is still not this address.
		if (request.headers.host !== `${LOOPBACK}:${port}`) {
			response.writeHead(403).end();
			return;
		}
		handle(request, response);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, LOOPBACK, resolve);
	});
	server.unref();
	const { port } = server.address() as AddressInfo;
	return { server, origin: `http://${LOOPBACK}:${port}` };
}

export async function readJson(request: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_MESSAGE_BYTES) throw new Error("Too large");
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
