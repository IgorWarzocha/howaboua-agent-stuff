// Agent Bridge's worker for guests in Roam.
import { equal, field, object } from "../relay/protocol.ts";
import { openDoor } from "./door.ts";
import { remoteSeat } from "./seats.ts";
import { CALLBACK_HOST, type Settings, wakeOf } from "./settings.ts";

function list(env: NodeJS.ProcessEnv, name: string) {
	const value: unknown = JSON.parse(field(env, name));
	if (!Array.isArray(value)) throw new Error(`${name} is a JSON list`);
	return value.map(object);
}

function keys(env: NodeJS.ProcessEnv) {
	const connections = list(env, "ROAM_CONNECTIONS").map(({ key, guests }) => ({
		key: field({ key }, "key"),
		guests: Array.isArray(guests) ? guests.map(String) : [],
	}));
	if (connections.some(({ key }) => !/^[!-~]{32,}$/.test(key)))
		throw new Error("Use connection keys of at least 32 printable characters");
	if (new Set(connections.map(({ key }) => key)).size !== connections.length)
		throw new Error("Every connection needs a key of its own");
	return connections;
}

export function settingsFrom(env: NodeJS.ProcessEnv): Settings {
	const base = env.ROAM_URL ?? "http://127.0.0.1:8799";
	const { protocol, hostname } = new URL(base);
	if (protocol !== "http:" || !["127.0.0.1", "localhost"].includes(hostname))
		throw new Error("ROAM_URL is this machine's own Roam, over HTTP");
	return {
		port: Number(env.ROAM_PORT ?? 8803),
		dir: field(env, "ROAM_STATE_DIR"),
		callbackHost: env.DOT_CALLBACK_HOST ?? CALLBACK_HOST,
		guests: list(env, "ROAM_GUESTS").map(({ id, key, ...wake }) => ({
			id: String(id),
			seat: remoteSeat(base, field({ key }, "key")),
			wake: wakeOf(
				Object.fromEntries(
					Object.entries(wake).map(([name, value]) => [name, String(value)]),
				),
			),
		})),
		connections: keys(env).map(({ key, guests }) => ({
			accepts: (given) => equal(given, key),
			guests,
		})),
	};
}

if (process.argv[1] === import.meta.filename) {
	process.umask(0o077);
	// Agent Bridge checks settings with require(), which refuses a top-level await.
	void openDoor(settingsFrom(process.env), console.error).then((close) => {
		const stop = () => void close().then(() => process.exit(0));
		process.once("SIGTERM", stop);
		process.once("SIGINT", stop);
	});
}
