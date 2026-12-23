// A Pi's routines and the clock that starts them. The shape follows Mario Zechner's pi-roam-automation (MIT).
import {
	and,
	arr,
	bool,
	epochNow,
	epochOf,
	eq,
	gt,
	invalid,
	method,
	nul,
	obj,
	query,
	reportError,
	SessionId,
	str,
	type Tx,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Routine } from "../contract.ts";
import {
	type RoamContext,
	type RoamFacetHost,
	routinesPlugin,
} from "../plugin.ts";
import {
	following,
	NEVER,
	remember,
	type Rest,
	restOf,
	type Row,
	Rows,
	shown,
} from "./rows.ts";
import { runRoutine } from "./run.ts";
import { Alarm } from "./timer.ts";

const MAX_ROUTINES = 50;
const MAX_SUGGESTIONS = 3;
const MAX_AT_ONCE = 8;
const RETRY_MS = 5 * 60_000;

export const RoutineStore = routinesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		all: arr(Routine),
		save: method(obj({ routine: Routine }), Routine),
		of: method(obj({ session: SessionId }), arr(Routine)),
		pause: method(
			obj({ session: SessionId, name: str(), paused: bool() }),
			Routine,
		),
		run: method(obj({ session: SessionId, name: str() }), Routine),
		remove: method(obj({ session: SessionId, name: str() }), nul()),
		removeSession: method(obj({ session: SessionId }), nul()),
		/** A person's answer to a suggestion. */
		answer: method(obj({ id: str(), yes: bool() }), nul()),
	},
});

export function serveStore(host: RoamFacetHost) {
	host.serve(RoutineStore, (_params, self) => {
		const rows = self.table(Rows);
		const runtime = self.registry(ServerRuntime);
		const waiting = query(Rows)
			.where((row) => and(eq(row.paused, false), gt(row.nextAt, NEVER)))
			.orderBy((row) => row.nextAt, "asc");
		const due = self.query(rows, waiting, MAX_AT_ONCE * 2);
		const all = self.query(
			rows,
			query(Rows).orderBy((row) => row.id, "asc"),
			1_000,
		);
		const running = new Set<string>();
		const live = Promise.withResolvers<RoamContext>();
		const alarm = self.open(
			async () => new Alarm(() => void wake()),
			(open) => open.set(undefined),
		);
		const arm = () =>
			alarm.value.set(
				running.size >= MAX_AT_ONCE
					? undefined
					: due.value.find(({ id }) => !running.has(id))?.nextAt,
			);

		async function wake() {
			const ctx = await live.promise;
			if (ctx.abortSignal?.aborted) return;
			const now = epochNow();
			for (const row of due.value)
				if (row.nextAt <= now && running.size < MAX_AT_ONCE)
					start(row, String(row.nextAt), ctx);
			arm();
		}

		function start(row: Row, slot: string, ctx: RoamContext) {
			if (running.has(row.id)) return;
			running.add(row.id);
			void runRoutine(shown(row), slot, row.failures, runtime.value, ctx)
				.then((run) => ran(row, run, ctx))
				.catch((error: unknown) =>
					reportError(`routines: ${row.name}`, error, ctx),
				)
				.finally(() => {
					running.delete(row.id);
					if (!ctx.abortSignal?.aborted) arm();
				});
		}

		function ran(
			before: Row,
			outcome: Awaited<ReturnType<typeof runRoutine>>,
			ctx: RoamContext,
		) {
			return self.tx(async (tx) => {
				const row = await tx.get(rows, { id: before.id });
				if (!row) return;
				if (outcome === "gone") {
					tx.delete(rows, { id: row.id });
					return;
				}
				const rest = restOf(row.rest);
				const at = epochNow();
				const { ending, text, memory, cost, done } = outcome;
				const failed = ending === "failed";
				const failures = failed ? row.failures + 1 : 0;
				// Run by hand after it was done: it stays done.
				const over = done || row.nextAt === NEVER;
				const next = over ? NEVER : following(rest, row.anchor, at);
				const retry = epochOf(at + RETRY_MS);
				// Saved again meanwhile: that already set what comes next.
				const same = row.nextAt === before.nextAt;
				tx.update(
					rows,
					{ id: row.id },
					{
						failures,
						// One retry, in case the network was away. Then it waits for a fix.
						...(failures > 1 ? { paused: true } : {}),
						...(same
							? {
									nextAt:
										failures === 1 && !over && (next === NEVER || next > retry)
											? retry
											: next,
								}
							: {}),
						rest: JSON.stringify({
							...rest,
							...(memory === undefined || !same ? {} : { memory }),
							runs: rest.runs + 1,
							quiet: ending === "quiet" ? rest.quiet + 1 : 0,
							recent: remember(rest.recent, {
								at,
								ending,
								text,
								...(cost ? { cost } : {}),
							}),
						} satisfies Rest),
					},
				);
			}, ctx);
		}

		self.onLive(async (ctx) => {
			live.resolve(ctx);
			await untilAborted(ctx);
		});
		self.on(due, arm);

		async function find(tx: Tx, session: SessionId, name: string) {
			const { items } = await tx.page(
				rows,
				query(Rows)
					.where((row) => and(eq(row.session, session), eq(row.name, name)))
					.orderBy((row) => row.name, "asc"),
				1,
			);
			if (!items[0]) throw invalid("args", `No routine called "${name}"`);
			return items[0];
		}
		const of = (tx: Tx, session: SessionId) =>
			tx.page(
				rows,
				query(Rows)
					.where((row) => eq(row.session, session))
					.orderBy((row) => row.name, "asc"),
				MAX_ROUTINES,
			);

		return {
			all: self.derive([all], ([items]) => items.map(shown)),
			save: ({ routine }, ctx) =>
				self.tx(async (tx) => {
					const { id, session, name, paused, nextAt: _, ...rest } = routine;
					const { items } = await of(tx, session);
					const old = items.find((item) => item.name === name);
					if (!old && items.length >= MAX_ROUTINES)
						throw invalid("args", `At most ${MAX_ROUTINES} routines`);
					const now = epochNow();
					const nextAt = following(rest, now, now);
					if (nextAt === NEVER)
						throw invalid("args", "That time has already passed");
					const before = old && restOf(old.rest);
					if (rest.state === "suggested") {
						if (before?.state === "declined")
							throw invalid(
								"args",
								"The user said no to this before. Save it without suggest only if they ask for it",
							);
						if (before?.state === "on")
							throw invalid("args", "That routine is already running");
						const open = items.filter(
							(item) => restOf(item.rest).state === "suggested",
						);
						if (open.length >= MAX_SUGGESTIONS && !before)
							throw invalid("args", "The user still has suggestions to answer");
					}
					const row = {
						id: old?.id ?? (id || uuidv7()),
						session,
						name,
						paused,
						nextAt,
						failures: 0,
						anchor: now,
						rest: JSON.stringify({
							...rest,
							runs: (before?.runs ?? 0) + rest.recent.length,
							quiet: 0,
							recent: rest.recent.reduceRight(
								(kept, run) => remember(kept, run),
								before?.recent ?? [],
							),
						} satisfies Rest),
					};
					tx.put(rows, row);
					return shown(row);
				}, ctx),
			of: ({ session }, ctx) =>
				self.tx(async (tx) => (await of(tx, session)).items.map(shown), ctx),
			pause: ({ session, name, paused }, ctx) =>
				self.tx(async (tx) => {
					const row = await find(tx, session, name);
					const now = epochNow();
					const next = following(restOf(row.rest), row.anchor, now);
					const change = paused
						? { paused }
						: { paused, failures: 0, nextAt: next };
					tx.update(rows, { id: row.id }, change);
					return shown({ ...row, ...change });
				}, ctx),
			run: async ({ session, name }, ctx) => {
				const row = await self.tx((tx) => find(tx, session, name), ctx);
				start(row, `now-${epochNow()}`, await live.promise);
				return shown(row);
			},
			remove: ({ session, name }, ctx) =>
				self.tx(async (tx) => {
					const { id, rest } = await find(tx, session, name);
					if (restOf(rest).state === "suggested")
						throw invalid("args", "The user answers this one in the Inbox");
					tx.delete(rows, { id });
					return null;
				}, ctx),
			answer: ({ id, yes }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { id });
					const rest = row && restOf(row.rest);
					if (!rest || rest.state !== "suggested") return null;
					const now = epochNow();
					const state = yes ? "on" : "declined";
					tx.update(
						rows,
						{ id },
						{
							paused: !yes,
							anchor: now,
							nextAt: following(rest, now, now),
							rest: JSON.stringify({ ...rest, state } satisfies Rest),
						},
					);
					return null;
				}, ctx),
			removeSession: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for (const { id } of (await of(tx, session)).items)
						tx.delete(rows, { id });
					return null;
				}, ctx),
		};
	});
}
