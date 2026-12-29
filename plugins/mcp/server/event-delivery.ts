// Runs a server's saved subscriptions while it is connected, and hands their events to the conversations.
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import type { Owner } from "../contract.ts";
import type { McpConnection } from "../shared/connection.ts";
import {
	type EventOccurrence,
	type EventPosition,
	listEventTypes,
	runSubscription,
} from "../shared/events.ts";
import { pause } from "../shared/protocol.ts";
import { eventNotice, subscriptionEnded } from "../shared/tool-copy.ts";
import type { StoredSubscription } from "./store.ts";

/** Events close together arrive as one message, and a busy source wakes the agent at most this often. */
const BATCH_MS = 1_000;
const MIN_GAP_MS = 30_000;
const MAX_BATCH = 50;

export interface DeliveryParts {
	readonly server: string;
	readonly send: (
		owner: Owner,
		author: string,
		text: string,
		requestId: string,
		context: Context,
	) => Promise<void>;
	readonly save: (
		subscription: StoredSubscription,
		context: Context,
	) => Promise<void>;
	readonly remove: (id: string, context: Context) => Promise<void>;
}

export class EventDelivery {
	readonly #parts: DeliveryParts;
	readonly #running = new Map<string, AbortController>();

	constructor(parts: DeliveryParts) {
		this.#parts = parts;
	}

	active(id: string): boolean {
		return this.#running.has(id);
	}

	/** Starts what is saved and not running, and stops what is no longer saved. */
	follow(
		connection: McpConnection | undefined,
		saved: readonly StoredSubscription[],
		context: Context,
	): void {
		for (const [id, stop] of this.#running)
			if (!saved.some((subscription) => subscription.id === id)) stop.abort();
		if (!connection || connection.closed.aborted) return;
		for (const subscription of saved)
			if (!this.#running.has(subscription.id))
				void this.#run(connection, subscription, context);
	}

	async #run(
		connection: McpConnection,
		saved: StoredSubscription,
		context: Context,
	): Promise<void> {
		const { arguments: args, event, id, label, owner } = saved;
		const { remove, send, server } = this.#parts;
		const stop = new AbortController();
		this.#running.set(id, stop);
		const signal = AbortSignal.any([
			stop.signal,
			connection.closed,
			...(context.abortSignal ? [context.abortSignal] : []),
		]);
		const report = (error: unknown) => {
			if (!signal.aborted)
				reportError(`mcp: subscription ${id} of ${server}`, error, context);
		};
		const batches = new Batches(this.#parts, saved, signal, context, report);
		try {
			let types;
			let retryMs = 1_000;
			while (!signal.aborted) {
				try {
					types = await listEventTypes(connection, signal);
					break;
				} catch (error) {
					report(error);
					await pause(retryMs * (0.5 + Math.random()), signal);
					retryMs = Math.min(300_000, retryMs * 2);
				}
			}
			if (!types || signal.aborted) return;
			const type = types.find(({ name }) => name === event);
			const why = type
				? await runSubscription(
						connection,
						type,
						args,
						saved,
						{
							onEvent: (received) => batches.add(received),
							onGap: () => batches.gap(),
							onPosition: (position) => {
								batches.position = position;
							},
						},
						signal,
					)
				: "The server no longer offers it";
			await batches.done();
			if (why === undefined || signal.aborted) return;
			await remove(id, context);
			await send(
				owner,
				label,
				subscriptionEnded(id, `${label}/${event}`, why),
				`mcp-event:${id}:ended`,
				context,
			);
		} catch (error) {
			report(error);
		} finally {
			if (this.#running.get(id) === stop) this.#running.delete(id);
		}
	}
}

class Batches {
	position: EventPosition;
	readonly #parts: DeliveryParts;
	readonly #saved: StoredSubscription;
	readonly #signal: AbortSignal;
	readonly #context: Context;
	readonly #report: (error: unknown) => void;
	#waiting: EventOccurrence[] = [];
	#missed = false;
	#deliveredAt = 0;
	#work = Promise.resolve();

	constructor(
		parts: DeliveryParts,
		saved: StoredSubscription,
		signal: AbortSignal,
		context: Context,
		report: (error: unknown) => void,
	) {
		this.position = saved;
		this.#parts = parts;
		this.#saved = saved;
		this.#signal = signal;
		this.#context = context;
		this.#report = report;
	}

	add(event: EventOccurrence): void {
		this.#waiting.push(event);
		this.#schedule();
	}

	gap(): void {
		this.#missed = true;
		this.#schedule();
	}

	async done(): Promise<void> {
		await this.#work;
		// No later event can trigger another flush. If the retry fails, let
		// the owner keep the subscription at its last saved position.
		while (!this.#signal.aborted && (this.#waiting.length || this.#missed))
			await this.#flush();
	}

	#schedule(): void {
		this.#work = this.#work.then(() => this.#flush()).catch(this.#report);
	}

	async #flush(): Promise<void> {
		if (this.#waiting.length === 0 && !this.#missed) return;
		await pause(
			Math.max(BATCH_MS, this.#deliveredAt + MIN_GAP_MS - Date.now()),
			this.#signal,
		);
		if (this.#signal.aborted) return;
		const { id, label, owner } = this.#saved;
		const events = this.#waiting.slice(0, MAX_BATCH);
		const { cursor, seen } = this.position;
		await this.#parts.send(
			owner,
			label,
			eventNotice(id, label, events, this.#missed),
			`mcp-event:${id}:${events.at(-1)?.eventId ?? cursor ?? "gap"}`,
			this.#context,
		);
		this.#waiting = this.#waiting.slice(events.length);
		this.#missed = false;
		this.#deliveredAt = Date.now();
		// Saved once the conversation has the events: a crash repeats them rather than losing them.
		if (this.#waiting.length === 0)
			await this.#parts.save(
				{ ...this.#saved, cursor, seen: [...seen] },
				this.#context,
			);
	}
}
