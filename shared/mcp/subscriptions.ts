// Streams a server keeps open: change notifications, and requests that report until they are ended.
import type { SubscriptionFilter } from "@earendil-works/pi-mcp";
import { McpError } from "../mcp-client.ts";
import type { McpConnection } from "./connection.ts";
import { isObject, type JsonObject, pause } from "./protocol.ts";

const FOLLOW_RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 300_000];

/** What `subscriptions/listen` may be asked for, with the fields the extensions add. */
export type FollowFilter = SubscriptionFilter & {
	readonly taskIds?: string[];
	readonly eventsListChanged?: boolean;
};

/**
 * Keeps `filter`'s notifications coming until `signal` aborts or the connection closes. `onOpen` runs
 * each time the server agreed, with what it agreed to: changes since the last time were missed.
 */
export async function follow(
	connection: McpConnection,
	filter: FollowFilter,
	signal: AbortSignal,
	onOpen: (accepted: JsonObject) => void,
): Promise<void> {
	if (!connection.stateless) return;
	const stop = AbortSignal.any([signal, connection.closed]);
	let failures = 0;
	while (!stop.aborted) {
		const openedAt = Date.now();
		const { client, tap } = connection.session;
		let id: string | number | undefined;
		let agreed = false;
		const off = client.onNotification(
			"notifications/subscriptions/acknowledged",
			(params) => {
				if (
					agreed ||
					!isObject(params) ||
					subscriptionOf(params) !== String(id)
				)
					return;
				agreed = true;
				const accepted = params["notifications"];
				onOpen(isObject(accepted) ? accepted : {});
			},
		);
		try {
			const opening = client.listen(filter, { signal: stop });
			id = tap.lastRequestId;
			await (
				await opening
			).closed;
		} catch (error) {
			// Refused: asking again gives the same answer.
			if (error instanceof McpError && error.code !== -32603) return;
		} finally {
			off();
		}
		const last = FOLLOW_RETRY_DELAYS_MS.length - 1;
		failures =
			Date.now() - openedAt > 30_000 ? 0 : Math.min(failures + 1, last);
		await pause(FOLLOW_RETRY_DELAYS_MS[failures] ?? 0, stop);
	}
}

/** Runs a request that stays open, handing over the notifications that name it. */
export async function openStream(
	connection: McpConnection,
	method: string,
	params: JsonObject,
	notifications: readonly string[],
	onNotification: (method: string, params: JsonObject) => void,
	signal: AbortSignal,
): Promise<void> {
	const { client, tap } = connection.session;
	let id: string | number | undefined;
	const stops = notifications.map((name) =>
		client.onNotification(name, (received) => {
			if (isObject(received) && subscriptionOf(received) === String(id))
				onNotification(name, received);
		}),
	);
	try {
		const ended = client.request(method, params, {
			signal,
			timeoutMs: Number.POSITIVE_INFINITY,
		});
		id = tap.lastRequestId;
		await ended;
	} finally {
		for (const stop of stops) stop();
	}
}

function subscriptionOf(params: JsonObject): string | undefined {
	const meta = params["_meta"];
	const id = isObject(meta)
		? meta["io.modelcontextprotocol/subscriptionId"]
		: undefined;
	return typeof id === "string" || typeof id === "number"
		? String(id)
		: undefined;
}
