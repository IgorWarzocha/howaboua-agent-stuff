// How a session file remembers its event subscriptions.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { EventPosition } from "./shared/events.ts";
import { isObject, type JsonObject } from "./shared/protocol.ts";

export const SUBSCRIPTION_ENTRY = "mcp-subscription";

export interface SubscriptionEntry {
	readonly id: string;
	readonly server: string;
	readonly event: string;
	readonly args: JsonObject;
	readonly position: EventPosition;
	readonly ended?: true;
}

function readEntry(data: unknown): SubscriptionEntry | undefined {
	if (!isObject(data)) return undefined;
	const { args, ended, event, id, position, server } = data;
	if (
		typeof id !== "string" ||
		typeof server !== "string" ||
		typeof event !== "string" ||
		!isObject(args) ||
		!isObject(position)
	)
		return undefined;
	const { cursor, seen } = position;
	return {
		id,
		server,
		event,
		args,
		position: {
			cursor: typeof cursor === "string" ? cursor : null,
			seen: Array.isArray(seen)
				? seen.filter((item) => typeof item === "string")
				: [],
		},
		...(ended === true ? { ended } : {}),
	};
}

/** The branch's open subscriptions, and the highest number given to one so far. */
export function savedSubscriptions(ctx: ExtensionContext): {
	readonly count: number;
	readonly open: readonly SubscriptionEntry[];
} {
	const open = new Map<string, SubscriptionEntry>();
	let count = 0;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "custom" || entry.customType !== SUBSCRIPTION_ENTRY)
			continue;
		const saved = readEntry(entry.data);
		if (!saved) continue;
		count = Math.max(count, Number(saved.id.slice(1)) || 0);
		if (saved.ended) open.delete(saved.id);
		else open.set(saved.id, saved);
	}
	return { count, open: [...open.values()] };
}
