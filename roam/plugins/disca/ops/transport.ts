import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MAX_RECEIPT_REFS = 20;
const REQUEST_ID = /^discord:[1-9]\d{0,19}$/u;
const RECEIPT_KEY =
	/^(?:(discord:[1-9]\d{0,19}):(?:(?:final|entry:\d{1,16}):\d{1,16}|tool:\d{1,16})|workshop:\d{1,16}:\d{1,16}|tool:\d{1,16})$/u;

type UncertainSendRef = {
	state: "started" | "uncertain";
	requestId?: string;
	receiptKey?: string;
};

export type TransportOps =
	| { availability: "missing" | "unavailable" }
	| {
			availability: "available";
			terminalHold?: { requestId?: string; waitStartedAtMs?: number };
			uncertainSends: { count: number; refs: UncertainSendRef[] };
			uncertainThreads?: {
				count: number;
				refs: { stage: "creating" | "opening"; threadId?: string }[];
			};
	  };

/** Current unresolved transport state has no reliable event clock, so it is not windowed. */
export function readTransportOps(path: string): TransportOps {
	try {
		const file = lstatSync(path, { throwIfNoEntry: false });
		if (!file) return { availability: "missing" };
		if (!file.isFile()) return { availability: "unavailable" };

		const db = new DatabaseSync(path, { readOnly: true });
		try {
			db.exec("PRAGMA query_only = ON; BEGIN");
			if (
				!db
					.prepare(
						"SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'disca_discord_settings'",
					)
					.get()
			)
				return { availability: "missing" };
			const hold = db
				.prepare(`
        SELECT turns.request, turns.wait_started FROM disca_discord_settings AS settings
        JOIN disca_discord_turns AS turns ON turns.request = settings.value
        WHERE settings.key = 'terminal_hold' AND turns.prompt IS NOT NULL
      `)
				.get();
			const requestId =
				typeof hold?.["request"] === "string" &&
				REQUEST_ID.test(hold["request"])
					? hold["request"]
					: undefined;
			const waitStartedAtMs =
				typeof hold?.["wait_started"] === "number" &&
				Number.isSafeInteger(hold["wait_started"]) &&
				hold["wait_started"] >= 0
					? hold["wait_started"]
					: undefined;
			const uncertainThreads = readUncertainThreads(db);
			return {
				availability: "available",
				...(hold
					? {
							terminalHold: {
								...(requestId === undefined ? {} : { requestId }),
								...(waitStartedAtMs === undefined ? {} : { waitStartedAtMs }),
							},
						}
					: {}),
				uncertainSends: readUncertainSends(db),
				...(uncertainThreads && { uncertainThreads }),
			};
		} finally {
			db.close();
		}
	} catch {
		// No database errors or local paths are exposed through the report.
		return { availability: "unavailable" };
	}
}

function readUncertainThreads(db: DatabaseSync) {
	if (
		!db
			.prepare(
				"SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'disca_discord_managed_threads'",
			)
			.get()
	)
		return;
	const unresolved = "state IN ('creating', 'opening')";
	const count = db
		.prepare(
			`SELECT count(*) AS n FROM disca_discord_managed_threads WHERE ${unresolved}`,
		)
		.get()?.["n"];
	if (typeof count !== "number")
		throw new Error("Invalid Discord thread receipt count.");
	if (!count) return;
	const refs: { stage: "creating" | "opening"; threadId?: string }[] = [];
	for (const { id, state } of db
		.prepare(`
    SELECT CASE WHEN length(id) <= 20 THEN id END AS id, state FROM disca_discord_managed_threads AS threads
    WHERE ${unresolved} ORDER BY threads.id LIMIT ?
  `)
		.all(MAX_RECEIPT_REFS)) {
		if (state !== "creating" && state !== "opening") continue;
		refs.push({
			stage: state,
			...(typeof id === "string" &&
				/^[1-9]\d{0,19}$/u.test(id) && { threadId: id }),
		});
	}
	return { count, refs };
}

function readUncertainSends(db: DatabaseSync): {
	count: number;
	refs: UncertainSendRef[];
} {
	// A resident can have imported routes before the gateway is first started.
	if (
		!db
			.prepare(
				"SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'disca_discord_deliveries'",
			)
			.get()
	) {
		return { count: 0, refs: [] };
	}
	// Confirmed receipts have no timestamp: neither inbox creation nor final wait dates a send.
	const unresolved = "state IN ('started', 'uncertain')";
	const count = db
		.prepare(
			`SELECT count(*) AS n FROM disca_discord_deliveries WHERE ${unresolved}`,
		)
		.get()?.["n"];
	if (typeof count !== "number")
		throw new Error("Invalid Discord receipt count.");
	const refs: UncertainSendRef[] = [];
	for (const { key, state } of db
		.prepare(`
    SELECT CASE WHEN length(key) <= 64 THEN key END AS key, state
    FROM disca_discord_deliveries AS deliveries WHERE ${unresolved} ORDER BY state DESC, deliveries.key LIMIT ?
  `)
		.all(MAX_RECEIPT_REFS)) {
		if (state !== "uncertain" && state !== "started") continue;
		const match = typeof key === "string" ? RECEIPT_KEY.exec(key) : null;
		refs.push({
			state,
			...(match ? { receiptKey: match[0] } : {}),
			...(match?.[1] ? { requestId: match[1] } : {}),
		});
	}
	return { count, refs };
}
