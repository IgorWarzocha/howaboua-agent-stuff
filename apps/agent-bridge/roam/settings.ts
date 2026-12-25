// Who sits in Roam, how each one is woken and which key may speak as whom.
import {
	buildProviders,
	type Connector,
} from "../shared/connectors/catalog.ts";
import type { Seat } from "./seats.ts";

export type Wake =
	/** A signed MCP event to whoever subscribed. */
	| { type: "events" }
	/** A webhook of the guest's own, such as a Grok Bot routine. */
	| { type: "webhook"; connector: Connector; options: Record<string, string> };
export interface Guest {
	id: string;
	/** Names its files where the id can change. */
	store?: string;
	seat: Seat;
	wake: Wake;
}
/** Whoever holds the key speaks as one of these guests. */
export interface Connection {
	accepts(key: string): boolean;
	guests: string[];
}
export interface Settings {
	port: number;
	/** Where subscriptions are kept. */
	dir: string;
	callbackHost: string;
	guests: Guest[];
	connections: Connection[];
}

export const CALLBACK_HOST = "connectors.api.openai.com";
const connectors = buildProviders();

export function wakeOf(options: Record<string, string>): Wake {
	const { wake: type, ...rest } = options;
	if (type === "events") return { type };
	const connector = connectors.get(type ?? "");
	if (!connector)
		throw new Error(
			`Unknown wake "${type}". Choose from: events, ${[...connectors.keys()].join(", ")}`,
		);
	return { type: "webhook", connector, options: connector.validate(rest) };
}

export function check({ port, guests, connections }: Settings) {
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("Use a TCP port from 1 to 65535");
	const ids = guests.map(({ id }) => id);
	if (ids.some((id) => !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)))
		throw new Error("A guest id is lowercase letters, digits, _ and -");
	if (new Set(ids).size !== ids.length)
		throw new Error("Every guest needs an id of its own");
	for (const { guests: allowed } of connections) {
		if (!allowed.length || allowed.some((id) => !ids.includes(id)))
			throw new Error("A connection names guests that exist");
		if (
			allowed.filter(
				(id) => guests.find((guest) => guest.id === id)?.wake.type === "events",
			).length > 1
		)
			throw new Error("One connection can subscribe for one guest only");
	}
}
