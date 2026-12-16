import { hash } from "node:crypto";
import { once } from "node:events";
import { lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, type IncomingMessage, request } from "node:http";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

function socketPath(config: string) {
	const directory = join(homedir(), ".local/state/agent-bridge");
	mkdirSync(directory, { recursive: true, mode: 0o700 });
	const stat = lstatSync(directory);
	if (
		!stat.isDirectory() ||
		stat.uid !== process.getuid?.() ||
		stat.mode & 0o022
	)
		throw new Error("Use an owner-controlled Agent Bridge state directory.");
	const path = join(directory, hash("sha256", config).slice(0, 20) + ".sock");
	if (Buffer.byteLength(path) > 103)
		throw new Error("Agent Bridge control socket path too long.");
	return path;
}

// A hard stop can leave the socket behind. Never unlink a live supervisor.
async function clearStaleSocket(path: string) {
	const stat = lstatSync(path, { throwIfNoEntry: false });
	if (!stat) return;
	if (!stat.isSocket()) throw new Error("Control path is not a socket.");
	const socket = connect(path);
	try {
		await once(socket, "connect");
		throw new Error("Agent Bridge is already running for this config.");
	} catch (error) {
		if (
			!(
				error instanceof Error &&
				"code" in error &&
				error.code === "ECONNREFUSED"
			)
		)
			throw error;
		if (lstatSync(path).ino === stat.ino) unlinkSync(path);
	} finally {
		socket.destroy();
	}
}

export async function listenForRestarts(
	config: string,
	restart: (name: string) => Promise<string>,
) {
	const path = socketPath(config);
	await clearStaleSocket(path);
	let busy = false;
	const server = createServer((req, res) => {
		const name = req.url?.match(/^\/restart\/([a-z-]+)$/)?.[1];
		if (req.method !== "POST" || !name)
			return res.writeHead(400).end("Invalid restart request.");
		if (busy) return res.writeHead(409).end("A restart is in progress.");
		busy = true;
		void restart(name)
			.then(
				(summary) => res.end(summary),
				(error: unknown) =>
					res
						.writeHead(500)
						.end(error instanceof Error ? error.message : "Restart failed."),
			)
			.finally(() => {
				busy = false;
			});
	});
	server.maxRequestsPerSocket = 1;
	await once(server.listen(path), "listening");
	return server;
}

export async function requestRestart(config: string, name: string) {
	if (!/^[a-z-]+$/.test(name)) throw new Error("Invalid worker name.");
	const req = request({
		socketPath: socketPath(config),
		method: "POST",
		path: "/restart/" + name,
		signal: AbortSignal.timeout(240_000),
	});
	const res = await new Promise<IncomingMessage>((resolve, reject) => {
		req.once("error", reject);
		req.once("response", resolve);
		req.end();
	});
	let message = "";
	for await (const chunk of res) message += chunk;
	if (res.statusCode !== 200) throw new Error(message);
	console.log(message);
}
