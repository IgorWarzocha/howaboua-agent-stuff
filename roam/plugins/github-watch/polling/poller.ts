import type { RoamContext } from "../plugin.ts";
import { setTimeout as delay } from "node:timers/promises";
import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type Stored, paused, nextCheck } from "./schedule.ts";
import { type EventHook, type FeedHook, poll } from "./updates.ts";
import { WebhookState } from "../webhook/webhook.ts";

type Change = (apply: (items: Stored[]) => void) => Promise<void>;
const concurrency = 8;

export function nextPoll(items: readonly Stored[]) {
	let at = Infinity;
	for (const item of items)
		if (!paused(item)) at = Math.min(at, item.nextCheckAt);
	return at;
}

export function due(
	items: readonly Stored[],
	running: Map<string, AbortController>,
) {
	const now = Date.now();
	return items
		.filter((w) => !paused(w) && !running.has(w.id) && w.nextCheckAt <= now)
		.sort((a, b) => a.nextCheckAt - b.nextCheckAt)
		.slice(0, concurrency - running.size);
}

export function reconcile(items: Stored[]) {
	const now = Date.now();
	for (const w of items) {
		const initialDelay =
			w.firstCheck && w.target.kind === "pr" && w.lastDeliveryAt === undefined;
		if (!initialDelay && !paused(w) && !w.retries)
			w.nextCheckAt = Math.min(now, w.nextCheckAt);
	}
}

export async function checkDue(
	w: Stored,
	running: Map<string, AbortController>,
	change: Change,
	ctx: RoamContext,
	feed?: FeedHook,
	events?: EventHook,
) {
	const { id } = w;
	const active = new AbortController();
	running.set(id, active);
	const job = withAbortSignal(active.signal, ctx);
	const pause = async (error: string) =>
		change((items) => {
			const item = items.find((item) => item.id === id);
			if (item && !item.manualPause && !active.signal.aborted)
				item.error = error;
		});
	try {
		const outcome = await poll(w, ctx, job, pause, feed, events);
		if (!outcome) return;
		const webhook = await ctx.get(WebhookState, {});
		await change((items) => {
			const index = items.findIndex((item) => item.id === id);
			const item = items[index];
			if (!item || paused(item) || active.signal.aborted) return;
			if ("retry" in outcome) {
				const retries = item.retries ?? 0;
				item.nextCheckAt = Date.now() + outcome.retry;
				item.retries = retries + 1;
			} else if (outcome.done) items.splice(index, 1);
			else {
				item.snapshot = outcome.snapshot;
				item.firstCheck = false;
				item.lastCheckAt = Date.now();
				delete item.retries;
				// If another delivery raced this read, check again with a fresh submission key.
				const raced =
					item.lastDeliveryAt !== w.lastDeliveryAt ||
					item.installation !== w.installation;
				item.nextCheckAt = raced
					? Math.max(w.nextCheckAt + 1, item.lastCheckAt)
					: nextCheck(item, webhook.configured.value, item.lastCheckAt);
			}
		});
	} catch (error) {
		if (!active.signal.aborted && !ctx.abortSignal?.aborted)
			console.error("GitHub Watch state update failed", error);
	} finally {
		running.delete(id);
	}
}

// One slow machine must not block a webhook for a different watch.
export async function dispatch(
	signal: AbortSignal | undefined,
	next: () => number,
	tick: (restart: boolean) => Promise<number>,
) {
	const pending = new Set<Promise<void>>();
	function failed(error: unknown) {
		if (!signal?.aborted)
			console.error("GitHub Watch store poll failed", error);
	}
	try {
		let restart = true;
		while (!signal?.aborted) {
			if (pending.size < concurrency && (restart || next() <= Date.now())) {
				const batch = tick(restart)
					.then(() => {}, failed)
					.finally(() => pending.delete(batch));
				pending.add(batch);
				restart = false;
			}
			await delay(2000, undefined, { signal });
		}
	} finally {
		await Promise.allSettled(pending);
	}
}
