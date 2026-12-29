// Server events (the Events extension): what a server can report, and one subscription kept alive over a
// push stream, or by polling where the event type or the server offers no push.
import type { McpConnection } from "./connection.ts";
import { openStream } from "./subscriptions.ts";
import {
	errorMessage,
	EVENTS_EXTENSION,
	INVALID_PARAMS,
	isObject,
	type JsonObject,
	METHOD_NOT_FOUND,
	pause,
	protocolErrorCode,
} from "./protocol.ts";

const NOT_FOUND = -32023;
const FORBIDDEN = -32024;
const RESOURCE_EXHAUSTED = -32025;
const UNSUPPORTED = -32026;
/** Errors asking again won't clear. */
const FINAL = [
	INVALID_PARAMS,
	METHOD_NOT_FOUND,
	NOT_FOUND,
	FORBIDDEN,
	RESOURCE_EXHAUSTED,
	UNSUPPORTED,
];

const HEARTBEAT_MS = 30_000;
const MIN_POLL_MS = 1_000;
const MAX_FAILURE_PAUSE_MS = 300_000;
const SEEN_EVENTS = 256;

const STREAM_NOTIFICATIONS = [
	"active",
	"event",
	"heartbeat",
	"error",
	"terminated",
].map((kind) => "notifications/events/" + kind);

export interface EventType {
	readonly name: string;
	readonly title?: string;
	readonly description: string;
	/** The ways of delivery used here. Empty: the server only calls a public address. */
	readonly delivery: readonly ("push" | "poll")[];
	readonly inputSchema: JsonObject;
	readonly payloadSchema: JsonObject;
}

export interface EventOccurrence {
	readonly eventId: string;
	readonly name: string;
	readonly timestamp: string;
	readonly data: JsonObject;
}

/** Where a subscription is: enough to go on after a restart. */
export interface EventPosition {
	readonly cursor: string | null;
	/** The last events handed over, so none is handed over twice. */
	readonly seen: readonly string[];
}

export const EVENT_START: EventPosition = { cursor: null, seen: [] };

export interface EventHandlers {
	/** Runs before the position moves past the event, so a crash repeats it rather than losing it. */
	readonly onEvent: (event: EventOccurrence) => Promise<void> | void;
	/** The server skipped events between the last position and this one. */
	readonly onGap: () => Promise<void> | void;
	readonly onPosition: (position: EventPosition) => Promise<void> | void;
}

class Terminated extends Error {}

export async function listEventTypes(
	connection: McpConnection,
	signal?: AbortSignal,
): Promise<EventType[]> {
	if (!connection.extension(EVENTS_EXTENSION)) return [];
	const listed = await connection.list(
		"events/list",
		"events",
		signal ? { signal } : {},
	);
	const types = listed.flatMap((value) => {
		if (
			!isObject(value) ||
			typeof value["name"] !== "string" ||
			!Array.isArray(value["delivery"])
		)
			return [];
		const { name, title, description, inputSchema, payloadSchema } = value;
		const schema = isObject(inputSchema) ? inputSchema : { type: "object" };
		const { delivery } = value;
		return [
			{
				name,
				...(typeof title === "string" ? { title } : {}),
				description: typeof description === "string" ? description : "",
				delivery: (["push", "poll"] as const).filter((mode) =>
					delivery.includes(mode),
				),
				inputSchema: schema,
				payloadSchema: isObject(payloadSchema) ? payloadSchema : {},
			},
		];
	});
	// Over HTTP an event type with broken annotations can't be asked for.
	const invalid = connection.overHttp
		? connection.bindHeaders("events", types)
		: new Set<string>();
	return types.filter(({ name }) => !invalid.has(name));
}

function readOccurrence(value: unknown): EventOccurrence | undefined {
	if (
		!isObject(value) ||
		typeof value["eventId"] !== "string" ||
		typeof value["name"] !== "string"
	)
		return undefined;
	const { eventId, name, timestamp, data } = value;
	return {
		eventId,
		name,
		timestamp: typeof timestamp === "string" ? timestamp : "",
		data: isObject(data) ? data : {},
	};
}

const readCursor = (value: JsonObject) =>
	typeof value["cursor"] === "string" ? value["cursor"] : null;

/**
 * Runs a subscription until `signal` aborts, the connection closes, or the server ends it. Resolves with
 * why the server ended it; undefined when it can be taken up again from the last position.
 */
export async function runSubscription(
	connection: McpConnection,
	type: Pick<EventType, "name" | "delivery">,
	args: JsonObject,
	from: EventPosition,
	handlers: EventHandlers,
	signal: AbortSignal,
): Promise<string | undefined> {
	const stop = AbortSignal.any([signal, connection.closed]);
	let position = from;
	let failures = 0;
	let push = type.delivery.includes("push");
	if (type.delivery.length === 0)
		return "The server only delivers this event to a public web address";

	const moveTo = async (cursor: string | null, seen = position.seen) => {
		if (cursor === position.cursor && seen === position.seen) return;
		position = { cursor, seen };
		await handlers.onPosition(position);
	};
	const deliver = async (value: unknown, cursor?: string | null) => {
		const event = readOccurrence(value);
		if (!event || event.name !== type.name) return;
		if (!position.seen.includes(event.eventId)) {
			await handlers.onEvent(event);
			await moveTo(cursor === undefined ? position.cursor : cursor, [
				...position.seen.slice(1 - SEEN_EVENTS),
				event.eventId,
			]);
		} else if (cursor !== undefined) await moveTo(cursor);
	};
	const params = () => ({
		name: type.name,
		arguments: args,
		cursor: position.cursor,
	});

	const stream = async () => {
		const lifetime = new AbortController();
		let silence: ReturnType<typeof setTimeout> | undefined;
		let heartbeatMs: number | undefined;
		const heard = () => {
			clearTimeout(silence);
			// A program that is gone ends its output instead.
			if (heartbeatMs !== undefined && connection.overHttp)
				silence = setTimeout(
					() => lifetime.abort(new Error("The server went silent")),
					3 * heartbeatMs,
				);
		};
		let work = Promise.resolve();
		const handle = async (method: string, received: JsonObject) => {
			switch (method) {
				case "notifications/events/active":
					failures = 0;
					if (received["truncated"] === true) await handlers.onGap();
					await moveTo(readCursor(received));
					break;
				case "notifications/events/heartbeat":
					await moveTo(readCursor(received));
					break;
				case "notifications/events/event":
					await deliver(received, readCursor(received));
					break;
				case "notifications/events/terminated": {
					const error = received["error"];
					throw new Terminated(
						isObject(error) && typeof error["message"] === "string"
							? error["message"]
							: "The server ended the subscription",
					);
				}
			}
		};
		try {
			await openStream(
				connection,
				"events/stream",
				{ ...params(), heartbeatMs: HEARTBEAT_MS },
				STREAM_NOTIFICATIONS,
				(method, received) => {
					const granted = received["heartbeatMs"];
					if (typeof granted === "number" && granted > 0) heartbeatMs = granted;
					heard();
					work = work
						.then(() => (stop.aborted ? undefined : handle(method, received)))
						.catch((error: unknown) => lifetime.abort(error));
				},
				AbortSignal.any([stop, lifetime.signal]),
			);
		} catch (error) {
			lifetime.abort(error);
		}
		clearTimeout(silence);
		await work;
		if (lifetime.signal.aborted) throw lifetime.signal.reason;
	};

	const poll = async () => {
		const batch = await connection.request("events/poll", params(), {
			signal: stop,
		});
		failures = 0;
		if (batch["truncated"] === true) await handlers.onGap();
		const { events, nextPollMs } = batch;
		if (Array.isArray(events)) for (const event of events) await deliver(event);
		await moveTo(readCursor(batch));
		if (batch["hasMore"] === true) return;
		await pause(
			typeof nextPollMs === "number" && Number.isFinite(nextPollMs)
				? Math.max(MIN_POLL_MS, nextPollMs)
				: HEARTBEAT_MS,
			stop,
		);
	};

	while (!stop.aborted) {
		try {
			await (push ? stream() : poll());
			if (!push) continue;
		} catch (error) {
			if (stop.aborted) return undefined;
			if (error instanceof Terminated) return error.message;
			const code = protocolErrorCode(error);
			if (code === UNSUPPORTED && push && type.delivery.includes("poll")) {
				push = false;
				continue;
			}
			if (code !== undefined && FINAL.includes(code))
				return errorMessage(error);
		}
		// Spread out, so a restarted server isn't met by everyone at once.
		const wait = Math.min(MAX_FAILURE_PAUSE_MS, 1_000 * 2 ** failures++);
		await pause(wait * (0.5 + Math.random()), stop);
	}
	return undefined;
}
