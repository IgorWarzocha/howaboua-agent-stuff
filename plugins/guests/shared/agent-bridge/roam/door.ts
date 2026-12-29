// The whole service: wakes every guest and lets each one in by its connection's key. Agent Bridge runs it as a worker,
// the Roam plugin runs the same code for people without Agent Bridge.
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { closeInbox } from "../relay/inbox.ts";
import { listen } from "../relay/loopback.ts";
import { parse, type Result } from "../relay/protocol.ts";
import { answer, call } from "./mcp.ts";
import { check, type Settings } from "./settings.ts";
import { wakes } from "./wakes.ts";

export async function openDoor(
	settings: Settings,
	report: (line: string) => void,
) {
	check(settings);
	const { port, dir, guests, connections } = settings;
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const seats = new Map(guests.map(({ id, seat }) => [id, seat]));
	const woken = new Map(
		guests.map((guest) => [guest.id, wakes(settings, guest, report)]),
	);
	const listening = new Set(
		guests.flatMap(({ id, wake }) => (wake.type === "events" ? [id] : [])),
	);

	async function handle(
		path: string,
		headers: IncomingHttpHeaders,
		raw: Buffer,
	): Promise<Result> {
		const key = /^Bearer ([!-~]+)$/i.exec(headers.authorization ?? "")?.[1];
		const mine = key && connections.find(({ accepts }) => accepts(key))?.guests;
		if (!mine) return [401, {}];
		// A browser never belongs here.
		if (headers.origin !== undefined) return [403, {}];
		const subscriber = mine.find((id) => listening.has(id));
		const inbox = subscriber ? woken.get(subscriber)!.inbox : undefined;
		const ask = (guest: string, tool: string, args: Record<string, unknown>) =>
			seats.get(guest)!.ask(tool, args);
		// Behind a proxy the path may keep its public prefix.
		const [, route] = /\/([a-z]+)$/.exec(path) ?? [];
		try {
			const data = parse(raw);
			switch (route) {
				case "mcp": {
					const reply = await answer(data, mine, ask, inbox);
					return reply ? [200, reply] : [202, {}];
				}
				case "call":
					return [200, await call(mine, data.tool, data.args, ask)];
				case "subscribe":
				case "unsubscribe":
				case "status":
					return inbox ? await inbox("/" + route, data) : [404, {}];
				default:
					return [404, {}];
			}
		} catch (error) {
			return [
				error instanceof TypeError || error instanceof SyntaxError ? 400 : 502,
				{},
			];
		}
	}

	const server = listen(port, handle);
	await once(server, "listening");
	const stop = new AbortController();
	const running = [...woken.values()].map(({ run }) => run(stop.signal));
	return async () => {
		stop.abort();
		server.close();
		server.closeAllConnections();
		await Promise.all(running);
		for (const { file } of woken.values()) closeInbox(file);
	};
}
