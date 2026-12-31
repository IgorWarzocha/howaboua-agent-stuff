import { str } from "@earendil-works/pi-roam/v1";
import { routinesPlugin } from "../plugin.ts";

export const MAX_PENDING_EVENTS = 16;

// Keep payloads out of the public routine list. One bounded FIFO per routine.
export const EventQueues = routinesPlugin.table("event-queues", {
	version: 1,
	columns: { id: str(), events: str() },
	key: ["id"],
});

export function pendingEvents(
	row: { events: string } | undefined,
): { slot: string; event: string }[] {
	return row ? JSON.parse(row.events) : [];
}
