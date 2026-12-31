// Shared optional Layer 1 server registry for session-scoped event-triggered routines.
import {
	type Context,
	plugin,
	type SessionId,
} from "@earendil-works/pi-roam/v1";

type RoutineEvent = {
	readonly source: string;
	readonly topic: string;
	readonly session: SessionId;
	readonly dedupeKey: string;
	readonly summary: string;
	readonly payload: Readonly<Record<string, unknown>>;
};

export type RoutineEventsService = {
	emit(
		event: RoutineEvent,
		ctx: Context,
	): Promise<{ readonly matched: number }>;
};

/** Optional event-trigger bridge served by `howaboua.routines` on the server facet. */
export const RoutineEvents = plugin("howaboua.routines").registry<
	RoutineEventsService | undefined,
	RoutineEventsService | undefined
>("events", { version: 1 });
