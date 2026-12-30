// A Pi's routines and the clock that starts them. The shape follows Mario Zechner's pi-roam-automation (MIT).
import {
	and,
	arr,
	bool,
	epochNow,
	epochOf,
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
import {
	EventQueues,
	pendingEvents,
	MAX_PENDING_EVENTS,
} from "./event-queues.ts";
import { runRoutine } from "./run.ts";
import { failed as failureText } from "../tool-copy.ts";
import { Alerts, deliverAlert } from "./alerts.ts";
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
		const alerts = self.table(Alerts);
		const notices = self.query(
			alerts,
			query(Alerts).orderBy((row) => row.at, "asc"),
			MAX_AT_ONCE,
		);
		const sending = new Set<string>();
		const queues = self.table(EventQueues);
		const pending = self.query(
			queues,
			query(EventQueues).orderBy((row) => row.id, "asc"),
			MAX_AT_ONCE * 2,
		);
		const live = Promise.withResolvers<RoamContext>();
		const alarm = self.open(
			async () => new Alarm(() => void wake()),
			(open) => open.set(undefined),
		);
		const arm = (retryAt = 0) => {
			const alert = notices.value.find(({ id }) => !sending.has(id))?.at;
			if (running.size >= MAX_AT_ONCE) return alarm.value.set(alert);
			const timed = due.value.find(({ id }) => !running.has(id))?.nextAt;
			const queued = pending.value.some(({ id }) => !running.has(id));
			const next = queued ? Math.min(timed ?? Infinity, retryAt) : timed;
			alarm.value.set(
				alert === undefined ? next : Math.min(alert, next ?? Infinity),
			);
		};

		async function wake() {
			const ctx = await live.promise;
			if (ctx.abortSignal?.aborted) return;
			const now = epochNow();
			for (const notice of notices.value) {
				if (notice.at > now || sending.has(notice.id)) continue;
				const { id, request } = notice;
				sending.add(id);
				void deliverAlert(notice, runtime.value, ctx)
					.catch((error: unknown) => {
						if (!ctx.abortSignal?.aborted)
							reportError("routines: failure alert", error, ctx);
						return false;
					})
					.then((sent) =>
						self.tx(async (tx) => {
							if ((await tx.get(alerts, { id }))?.request !== request) return;
							if (sent) tx.delete(alerts, { id });
							else
								tx.update(alerts, { id }, { at: epochOf(epochNow() + 30_000) });
						}, ctx),
					)
					.catch((error: unknown) => {
						if (!ctx.abortSignal?.aborted)
							reportError("routines: settle failure alert", error, ctx);
					})
					.finally(() => {
						sending.delete(id);
						if (!ctx.abortSignal?.aborted) arm();
					});
			}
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

		async function claimEvent(tx: Tx, id: string) {
			const queue = pendingEvents(await tx.get(queues, { id }));
			const next = queue.shift();
			if (!next) return;
			const row = await tx.get(rows, { id });
			const rest = row && restOf(row.rest);
			if (
				!row ||
				row.paused ||
				rest?.state !== "on" ||
				!isEventSchedule(rest.schedule)
			) {
				tx.delete(queues, { id });
				return;
			}
			if (queue.length) tx.put(queues, { id, events: JSON.stringify(queue) });
			else tx.delete(queues, { id });
			return { row, next };
		}

		async function drainEvents(ctx: RoamContext) {
			for (const { id } of pending.value) {
				if (running.size >= MAX_AT_ONCE || ctx.abortSignal?.aborted) return;
				if (running.has(id)) continue;
				// Reserve the slot across the claim. Never replay an already dispatched script.
				running.add(id);
				let claimed;
				try {
					claimed = await self.tx((tx) => claimEvent(tx, id), ctx);
				} finally {
					running.delete(id);
				}
				if (claimed)
					start(claimed.row, claimed.next.slot, ctx, claimed.next.event);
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
							runtime.value,
							ctx,
							getFeedBridge,
							event,
						).then((run) => ran(row, slot, run, ctx))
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
			slot: string,
			outcome: Awaited<ReturnType<typeof runRoutine>>,
			ctx: RoamContext,
		) {
			return self.tx(async (tx) => {
				const row = await tx.get(rows, { id: before.id });
				if (!row) return;
				if (outcome === "gone") {
					tx.delete(queues, { id: row.id });
					tx.delete(alerts, { id: row.id });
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
				if (sameSave && failed && !row.failures) {
					tx.put(alerts, {
						id: row.id,
						session: row.session,
						name: row.name,
						request: `routine:${row.id}:${slot}:failed`,
						text: failureText(row.name, text),
						at,
					});
				}
				const same = sameSave && row.nextAt === before.nextAt;
				const stopEvent =
					same && done === true && isEventSchedule(rest.schedule);
				if (stopEvent) tx.delete(queues, { id: row.id });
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
			arm();
			await untilAborted(ctx);
		});
		self.on(due, () => arm());
		self.on(notices, () => arm());
		self.on(pending, () => arm());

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
					if (before && (paused || before.schedule !== rest.schedule))
						tx.delete(queues, { id: row.id });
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
					if (paused) tx.delete(queues, { id: row.id });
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
					tx.delete(queues, { id });
					tx.delete(alerts, { id });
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
						tx.delete(queues, { id });
						tx.delete(alerts, { id });
						tx.delete(rows, { id });
					}
					return null;
				}, ctx),
			emit: async (
				{ source, topic, session, dedupeKey, summary, payloadJson },
				ctx,
			) => {
				let payload: unknown = {};
				try {
					payload = JSON.parse(payloadJson);
				} catch {
					payload = {};
				}
				const eventJson = JSON.stringify({ source, topic, summary, payload });
				return self.tx(async (tx) => {
					const { items } = await of(tx, session);
					let matched = 0;
					for (const row of items) {
						if (row.paused) continue;
						const rest = restOf(row.rest);
						if (
							rest.state !== "on" ||
							!matchesEventPattern(rest.schedule, topic)
						)
							continue;
						const { id } = row;
						const queue = pendingEvents(await tx.get(queues, { id }));
						if (!queue.some((item) => item.slot === dedupeKey)) {
							if (queue.length >= MAX_PENDING_EVENTS) continue;
							queue.push({ slot: dedupeKey, event: eventJson });
							tx.put(queues, { id, events: JSON.stringify(queue) });
						}
						matched++;
					}
					return { matched };
				}, ctx);
			},
		};
	});
}
