// A Pi's routines and the clock that starts them. The shape follows Mario Zechner's pi-roam-automation (MIT).
import {
	and,
	arr,
	bool,
	epochNow,
	eq,
	gt,
	int,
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
import { Routine, saveConflict } from "../contract.ts";
import { isEventSchedule, matchesEventPattern } from "../schedule.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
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

export const RoutineStore = routinesPlugin.local("store", {
	version: 2,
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
		/** Session-scoped event trigger for `on <pattern>` routines. */
		emit: method(
			obj({
				source: str(),
				topic: str(),
				session: SessionId,
				dedupeKey: str(),
				summary: str(),
				payloadJson: str(),
			}),
			obj({ matched: int() }),
		),
	},
});

export function serveStore(
	host: RoamFacetHost,
	getFeedBridge?: () => FeedBridgeService | undefined,
) {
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
		const MAX_PENDING_EVENTS = 16;
		const pendingEvents = new Map<
			string,
			Array<{ readonly slot: string; readonly event: string }>
		>();
		const live = Promise.withResolvers<RoamContext>();
		const alarm = self.open(
			async () => new Alarm(() => void wake()),
			(open) => open.set(undefined),
		);
		const arm = (retryAt = 0) => {
			if (running.size >= MAX_AT_ONCE) return alarm.value.set(undefined);
			const timed = due.value.find(({ id }) => !running.has(id))?.nextAt;
			const queued = [...pendingEvents.keys()].some((id) => !running.has(id));
			alarm.value.set(queued ? Math.min(timed ?? Infinity, retryAt) : timed);
		};

		async function wake() {
			const ctx = await live.promise;
			if (ctx.abortSignal?.aborted) return;
			const now = epochNow();
			for (const row of due.value)
				if (row.nextAt <= now && running.size < MAX_AT_ONCE)
					start(row, String(row.nextAt), ctx);
			try {
				await drainEvents(ctx);
			} catch (error) {
				if (ctx.abortSignal?.aborted) return;
				reportError("routines: drain events", error, ctx);
				arm(epochNow() + 1_000);
				return;
			}
			if (!ctx.abortSignal?.aborted) arm();
		}

		function enqueueEvent(
			row: Row,
			slot: string,
			ctx: RoamContext,
			event: string,
		): boolean {
			if (
				running.size < MAX_AT_ONCE &&
				!running.has(row.id) &&
				!pendingEvents.has(row.id)
			) {
				start(row, slot, ctx, event);
				return true;
			}
			const queue = pendingEvents.get(row.id) ?? [];
			if (queue.some((item) => item.slot === slot)) return true;
			if (queue.length >= MAX_PENDING_EVENTS) return false;
			queue.push({ slot, event });
			pendingEvents.set(row.id, queue);
			return true;
		}

		async function drainEvents(ctx: RoamContext) {
			for (const [id, queue] of [...pendingEvents]) {
				if (running.size >= MAX_AT_ONCE || ctx.abortSignal?.aborted) return;
				const next = queue[0];
				if (!next || running.has(id)) continue;
				const fresh = await self.tx((tx) => tx.get(rows, { id }), ctx);
				// Another wake, a manual run or a pause can win during the read.
				if (ctx.abortSignal?.aborted || running.size >= MAX_AT_ONCE) return;
				if (running.has(id) || pendingEvents.get(id)?.[0] !== next) continue;
				pendingEvents.delete(id);
				if (!fresh || fresh.paused) continue;
				const rest = restOf(fresh.rest);
				if (rest.state !== "on" || !isEventSchedule(rest.schedule)) continue;
				queue.shift();
				if (queue.length) pendingEvents.set(id, queue);
				start(fresh, next.slot, ctx, next.event);
			}
		}

		function start(row: Row, slot: string, ctx: RoamContext, event?: string) {
			if (running.has(row.id)) return;
			running.add(row.id);
			const routine = shown(row);
			const work =
				routine.state === "on"
					? runRoutine(
							routine,
							slot,
							row.failures,
							runtime.value,
							ctx,
							getFeedBridge,
							event,
						).then((run) => ran(row, run, ctx))
					: self.tx(async (tx) => {
							// Older versions could resume a suggestion. Take it off the clock unless just approved.
							const current = await tx.get(rows, { id: row.id });
							if (current && restOf(current.rest).state !== "on")
								tx.update(rows, { id: row.id }, { paused: true });
						}, ctx);
			void work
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
				// Event schedules share NEVER, and two saves can share a millisecond.
				const sameSave = rest.saveId === restOf(before.rest).saveId;
				const same = sameSave && row.nextAt === before.nextAt;
				const stopEvent =
					same && done === true && isEventSchedule(rest.schedule);
				tx.update(
					rows,
					{ id: row.id },
					{
						...(sameSave ? { failures } : {}),
						...(stopEvent ? { paused: true } : {}),
						...(same ? { nextAt: next } : {}),
						rest: JSON.stringify({
							...rest,
							...(memory === undefined || !same ? {} : { memory }),
							runs: rest.runs + 1,
							...(sameSave
								? { quiet: ending === "quiet" ? rest.quiet + 1 : 0 }
								: {}),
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
		self.on(due, () => arm());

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
					if (nextAt === NEVER && !isEventSchedule(rest.schedule))
						throw invalid("args", "That time has already passed");
					const before = old && restOf(old.rest);
					const conflict = saveConflict(
						before?.state,
						rest.state === "suggested",
					);
					if (conflict) throw invalid("args", conflict);
					if (rest.state === "suggested") {
						const open = items.filter(
							(item) => restOf(item.rest).state === "suggested",
						);
						if (open.length >= MAX_SUGGESTIONS)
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
							saveId: uuidv7(),
							runs: (before?.runs ?? 0) + rest.recent.length,
							quiet: 0,
							recent: rest.recent.reduceRight(
								(kept, run) => remember(kept, run),
								before?.recent ?? [],
							),
						} satisfies Rest),
					};
					if (before && before.schedule !== rest.schedule)
						pendingEvents.delete(row.id);
					tx.put(rows, row);
					return shown(row);
				}, ctx),
			of: ({ session }, ctx) =>
				self.tx(async (tx) => (await of(tx, session)).items.map(shown), ctx),
			pause: ({ session, name, paused }, ctx) =>
				self.tx(async (tx) => {
					const row = await find(tx, session, name);
					if (restOf(row.rest).state !== "on")
						throw invalid(
							"args",
							"Only active routines can be paused or resumed",
						);
					const now = epochNow();
					const next = following(restOf(row.rest), row.anchor, now);
					const change = paused
						? { paused }
						: { paused, failures: 0, nextAt: next };
					if (paused) pendingEvents.delete(row.id);
					tx.update(rows, { id: row.id }, change);
					return shown({ ...row, ...change });
				}, ctx),
			run: async ({ session, name }, ctx) => {
				const row = await self.tx((tx) => find(tx, session, name), ctx);
				if (restOf(row.rest).state !== "on")
					throw invalid("args", "Only approved routines can run");
				start(row, `now-${epochNow()}`, await live.promise);
				return shown(row);
			},
			remove: ({ session, name }, ctx) =>
				self.tx(async (tx) => {
					const { id, rest } = await find(tx, session, name);
					if (restOf(rest).state === "suggested")
						throw invalid("args", "The user answers this one in the Inbox");
					pendingEvents.delete(id);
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
					for (const { id } of (await of(tx, session)).items) {
						pendingEvents.delete(id);
						tx.delete(rows, { id });
					}
					return null;
				}, ctx),
			emit: async (
				{ source, topic, session, dedupeKey, summary, payloadJson },
				ctx,
			) => {
				const { items } = await self.tx((tx) => of(tx, session), ctx);
				const matching = items.filter((row) => {
					if (row.paused) return false;
					const rest = restOf(row.rest);
					return (
						rest.state === "on" && matchesEventPattern(rest.schedule, topic)
					);
				});
				if (!matching.length) return { matched: 0 };
				let payload: unknown = {};
				try {
					payload = JSON.parse(payloadJson);
				} catch {
					payload = {};
				}
				const eventJson = JSON.stringify({ source, topic, summary, payload });
				const liveCtx = await live.promise;
				if (liveCtx.abortSignal?.aborted) return { matched: 0 };
				let accepted = 0;
				for (const row of matching) {
					if (enqueueEvent(row, dedupeKey, liveCtx, eventJson)) accepted += 1;
				}
				return { matched: accepted };
			},
		};
	});
}
