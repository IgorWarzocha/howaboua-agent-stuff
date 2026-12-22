// The session's event subscriptions: kept across restarts, and handed to the agent in batches.
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { textContent } from "./content.ts";
import { notifyAgent } from "./notices.ts";
import {
	savedSubscriptions,
	SUBSCRIPTION_ENTRY,
	type SubscriptionEntry,
} from "./subscription-entries.ts";
import type { McpConnection } from "./shared/connection.ts";
import {
	EVENT_START,
	type EventOccurrence,
	type EventPosition,
	type EventType,
	listEventTypes,
	runSubscription,
} from "./shared/events.ts";
import {
	errorMessage,
	EVENTS_EXTENSION,
	type JsonObject,
} from "./shared/protocol.ts";
import {
	eventList,
	eventNotice,
	subscriptionEnded,
} from "./shared/tool-copy.ts";

/** Events close together arrive as one message, and a busy source wakes the agent at most this often. */
const BATCH_MS = 1_000;
const MIN_GAP_MS = 30_000;
const MAX_BATCH = 50;

interface Subscription {
	readonly id: string;
	readonly server: string;
	readonly event: string;
	readonly args: JsonObject;
	readonly stop: AbortController;
	position: EventPosition;
	saved: EventPosition;
	running: boolean;
	waiting: EventOccurrence[];
	missed: boolean;
	timer: ReturnType<typeof setTimeout> | undefined;
	deliveredAt: number;
}

export class EventDesk {
	readonly #pi: ExtensionAPI;
	readonly #onChange: () => void;
	readonly #connections = new Map<string, McpConnection>();
	readonly #subscriptions = new Map<string, Subscription>();
	#count = 0;

	constructor(pi: ExtensionAPI, onChange: () => void) {
		this.#pi = pi;
		this.#onChange = onChange;
	}

	restore(ctx: ExtensionContext): void {
		this.stop();
		const { count, open } = savedSubscriptions(ctx);
		this.#count = Math.max(this.#count, count);
		for (const saved of open) this.#add(saved);
		for (const connection of this.#connections.values())
			this.#resume(connection);
		this.#onChange();
	}

	/** Ends the session's subscriptions here, keeping where they were for its next start. */
	stop(): void {
		for (const subscription of this.#subscriptions.values()) {
			subscription.stop.abort();
			clearTimeout(subscription.timer);
			if (subscription.waiting.length === 0) this.#save(subscription);
		}
		this.#subscriptions.clear();
	}

	attach(connection: McpConnection): void {
		if (!connection.extension(EVENTS_EXTENSION)) return;
		this.#connections.set(connection.server, connection);
		connection.closed.addEventListener(
			"abort",
			() => {
				if (this.#connections.get(connection.server) === connection)
					this.#connections.delete(connection.server);
				this.#onChange();
			},
			{ once: true },
		);
		this.#resume(connection);
		this.#onChange();
	}

	get offered(): boolean {
		return this.#connections.size > 0;
	}

	async list(
		server: string | undefined,
		signal: AbortSignal | undefined,
	): Promise<string> {
		const connections = server
			? [this.#connection(server)]
			: [...this.#connections.values()];
		const listed = await Promise.all(
			connections.map(async (connection) =>
				(await listEventTypes(connection, signal)).map((type) => ({
					server: connection.server,
					type,
				})),
			),
		);
		return eventList(listed.flat());
	}

	async subscribe(
		server: string,
		event: string,
		args: JsonObject,
		signal: AbortSignal | undefined,
	): Promise<string> {
		const connection = this.#connection(server);
		const type = (await listEventTypes(connection, signal)).find(
			(candidate) => candidate.name === event,
		);
		if (!type) throw new Error(`${server} offers no event ${event}`);
		if (type.delivery.length === 0)
			throw new Error(`${event} is only delivered to a public web address`);
		const same = [...this.#subscriptions.values()].find(
			(other) =>
				other.server === server &&
				other.event === event &&
				JSON.stringify(other.args) === JSON.stringify(args),
		);
		if (same) return `Already subscribed as ${same.id}`;
		const subscription = this.#add({
			id: `e${++this.#count}`,
			server,
			event,
			args,
			position: EVENT_START,
		});
		this.#save(subscription, true);
		void this.#run(subscription, connection, type);
		this.#onChange();
		return `Subscribed as ${subscription.id}. Events arrive as messages.`;
	}

	unsubscribe(id: string): string {
		const subscription = this.#subscriptions.get(id);
		if (!subscription) throw new Error(`No subscription ${id}`);
		this.#end(subscription);
		return `Unsubscribed ${id}`;
	}

	status(): string {
		if (this.#subscriptions.size === 0) return "No subscriptions.";
		return [...this.#subscriptions.values()]
			.map(
				({ args, event, id, running, server }) =>
					`${id} ${server}/${event} ${JSON.stringify(args)}: ${running ? "active" : "waiting for the server to connect"}`,
			)
			.join("\n");
	}

	subscriptions(): readonly {
		readonly id: string;
		readonly server: string;
		readonly event: string;
	}[] {
		return [...this.#subscriptions.values()];
	}

	#connection(server: string): McpConnection {
		const connection = this.#connections.get(server);
		if (connection) return connection;
		const names = [...this.#connections.keys()].join(", ");
		throw new Error(
			`${server} offers no events${names ? `. Servers that do: ${names}` : ""}`,
		);
	}

	#add({ args, event, id, position, server }: SubscriptionEntry): Subscription {
		const subscription: Subscription = {
			id,
			server,
			event,
			args,
			stop: new AbortController(),
			position,
			saved: position,
			running: false,
			waiting: [],
			missed: false,
			timer: undefined,
			deliveredAt: 0,
		};
		this.#subscriptions.set(id, subscription);
		return subscription;
	}

	#save(subscription: Subscription, always = false): void {
		const { args, event, id, position, saved, server } = subscription;
		if (!always && position === saved) return;
		subscription.saved = position;
		this.#pi.appendEntry<SubscriptionEntry>(SUBSCRIPTION_ENTRY, {
			id,
			server,
			event,
			args,
			position,
		});
	}

	#end(subscription: Subscription): void {
		const { args, event, id, position, server } = subscription;
		subscription.stop.abort();
		clearTimeout(subscription.timer);
		this.#subscriptions.delete(id);
		this.#pi.appendEntry<SubscriptionEntry>(SUBSCRIPTION_ENTRY, {
			id,
			server,
			event,
			args,
			position,
			ended: true,
		});
		this.#onChange();
	}

	#resume(connection: McpConnection): void {
		const own = [...this.#subscriptions.values()].filter(
			(subscription) =>
				subscription.server === connection.server && !subscription.running,
		);
		if (own.length === 0) return;
		void listEventTypes(connection).then(
			(types) => {
				for (const subscription of own) {
					const type = types.find(({ name }) => name === subscription.event);
					if (type) void this.#run(subscription, connection, type);
					else this.#ended(subscription, "The server no longer offers it");
				}
			},
			// The next connection tries again.
			() => undefined,
		);
	}

	#ended(subscription: Subscription, why: string): void {
		if (!this.#subscriptions.has(subscription.id)) return;
		this.#end(subscription);
		notifyAgent(
			this.#pi,
			subscriptionEnded(
				subscription.id,
				`${subscription.server}/${subscription.event}`,
				why,
			),
		);
	}

	async #run(
		subscription: Subscription,
		connection: McpConnection,
		type: EventType,
	): Promise<void> {
		if (subscription.running) return;
		subscription.running = true;
		try {
			const why = await runSubscription(
				connection,
				type,
				subscription.args,
				subscription.position,
				{
					onEvent: (event) => {
						subscription.waiting.push(event);
						this.#schedule(subscription);
					},
					onGap: () => {
						subscription.missed = true;
						this.#schedule(subscription);
					},
					onPosition: (position) => {
						subscription.position = position;
					},
				},
				subscription.stop.signal,
			);
			if (why !== undefined) this.#ended(subscription, why);
		} catch (error) {
			this.#ended(subscription, errorMessage(error));
		} finally {
			subscription.running = false;
		}
	}

	#schedule(subscription: Subscription): void {
		subscription.timer ??= setTimeout(
			() => {
				subscription.timer = undefined;
				void this.#deliver(subscription);
			},
			Math.max(BATCH_MS, subscription.deliveredAt + MIN_GAP_MS - Date.now()),
		);
	}

	async #deliver(subscription: Subscription): Promise<void> {
		const events = subscription.waiting.splice(0, MAX_BATCH);
		const { missed } = subscription;
		subscription.missed = false;
		const content = await textContent(
			eventNotice(subscription.id, subscription.server, events, missed),
		);
		if (subscription.stop.signal.aborted) return;
		notifyAgent(this.#pi, content);
		subscription.deliveredAt = Date.now();
		if (subscription.waiting.length > 0) this.#schedule(subscription);
		else this.#save(subscription);
	}
}
