// How a routine is stored: what the clock and the queries need as columns, the rest as JSON text.
import {
	bool,
	EpochMs,
	epochOf,
	int,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { Routine, Run } from "../contract.ts";
import { routinesPlugin } from "../plugin.ts";
import { nextRun, parseSchedule } from "../schedule.ts";

const MAX_RECENT = 10;
const MAX_TEXT = 4_000;
/** Stored as the next run of a routine that has none. */
export const NEVER = epochOf(0);

export const Rows = routinesPlugin.table("routines", {
	version: 1,
	columns: {
		id: str(),
		session: SessionId,
		name: str(),
		paused: bool(),
		nextAt: EpochMs,
		/** Failed runs in a row. */
		failures: int(),
		/** Where intervals count from. */
		anchor: EpochMs,
		/** The other fields, as JSON text. */
		rest: str(),
	},
	key: ["id"],
	indexes: { by_due: ["paused", "nextAt"], by_session: ["session", "name"] },
});
export type Rest = Omit<
	Routine,
	"id" | "session" | "name" | "paused" | "nextAt"
> & { saveId?: string };
export type Row = {
	id: string;
	session: SessionId;
	name: string;
	paused: boolean;
	nextAt: EpochMs;
	failures: number;
	anchor: EpochMs;
	rest: string;
};

export const shown = ({
	id,
	session,
	name,
	paused,
	nextAt,
	rest,
}: Row): Routine => {
	const { saveId: _, ...fields } = restOf(rest);
	return { id, session, name, paused, nextAt, ...fields };
};

export const restOf = (text: string) => JSON.parse(text) as Rest;

export function following(rest: Rest, anchor: number, after: number) {
	const at = nextRun(
		parseSchedule(rest.schedule, rest.zone),
		rest.zone,
		after,
		anchor,
	);
	return at === undefined ? NEVER : epochOf(at);
}

export function remember(recent: readonly Run[], run: Run) {
	return [{ ...run, text: run.text.slice(0, MAX_TEXT) }, ...recent].slice(
		0,
		MAX_RECENT,
	);
}
