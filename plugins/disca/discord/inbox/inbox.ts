import type { DiscordReceipts } from "../delivery/receipts.ts";
import type { DatabaseSync } from "node:sqlite";
import type { DiscaConfig } from "../config.ts";
import type {
	DiscordInboundTurn,
	DiscordPendingMessageEdit,
	DiscordSessionMessage,
} from "../contracts.ts";
import { selectDiscordContext } from "./context-selection.ts";
import { DiscordReplyHistory } from "../reply-history.ts";
import {
	buildDiscordBatchPrompt,
	buildDiscordSessionText,
	buildDiscordWake,
	buildReactionText,
} from "../prompt.ts";
import {
	buildDiscordRoutes,
	DiscordRouteStore,
	type DiscordMessageRoute,
} from "./routes.ts";
import { DiscordMessageJournal } from "./message-journal.ts";
import { type DiscordReaction, DiscordReactions } from "./reactions.ts";
import { DiscordNapRhythm, type DiscordNapPlan } from "./nap-rhythm.ts";
import { DiscordBookmarks } from "./bookmarks.ts";
import {
	discordStateInitialized,
	openDiscordState,
	writeDiscordState,
} from "../state/state.ts";
import { DiscordThreadActivity } from "./thread-activity.ts";
import {
	DiscordThreadRhythm,
	type QuietThread,
	type ThreadRestPlan,
} from "./thread-rhythm.ts";
import { DiscordTurnStore, type DiscordTurn } from "./turn-store.ts";
import { DiscordWakeQueue } from "./wake-queue.ts";

type InboxConfig = Pick<
	DiscaConfig,
	| "discordChatEnabled"
	| "ownerId"
	| "maxQueue"
	| "attachmentRetentionDays"
	| "ambientWakeMinMessages"
	| "ambientWakeMaxMessages"
	| "excludedChannelIds"
>;
type Intake = "accepted" | "duplicate" | "full" | "paused";
type SessionClaim = {
	turn?: DiscordTurn | undefined;
	readyAt?: number | undefined;
	passive?: DiscordSessionMessage | undefined;
};
export type RestartWakeTarget = Pick<
	DiscordInboundTurn,
	"channelId" | "channelLabel" | "audience" | "replyToMessageId"
>;
const RESTART_WAKE_KEY = "restart_wake_v1";

/** Own the connection and transactions that tie admission, bookmarks, dialogue and claimed turns together. */
export class DiscordInbox {
	readonly db: DatabaseSync;
	readonly messages: DiscordMessageJournal;
	readonly turns: DiscordTurnStore;
	private readonly queue: DiscordWakeQueue;
	private readonly cursors: DiscordBookmarks;
	private readonly routes: DiscordRouteStore;
	private readonly threadActivity: DiscordThreadActivity;
	private readonly reactions: DiscordReactions;
	private naps?: DiscordNapRhythm;
	private threadRhythm?: DiscordThreadRhythm;

	private readonly config: InboxConfig;

	constructor(config: InboxConfig, residentPath: string, random = Math.random) {
		this.config = config;
		this.db = openDiscordState(residentPath);
		this.messages = new DiscordMessageJournal(this.db);
		this.cursors = new DiscordBookmarks(this.db);
		this.turns = new DiscordTurnStore(this.db, this.messages, config.ownerId);
		this.queue = new DiscordWakeQueue(this.db, config, random);
		this.reactions = new DiscordReactions(this.db);
		try {
			if (!discordStateInitialized(this.db))
				throw new Error(
					"Resident Discord state was not initialized under the lock.",
				);
			this.db
				.prepare(
					"INSERT OR IGNORE INTO disca_discord_settings VALUES ('paused', ?)",
				)
				.run(config.discordChatEnabled ? "0" : "1");
			this.routes = new DiscordRouteStore(this.db);
			this.threadActivity = new DiscordThreadActivity(
				this.db,
				config.excludedChannelIds,
			);
		} catch (error) {
			this.db.close();
			throw error;
		}
	}

	/** Upgrade work that hasn't been bound to a legacy prompt, preserving accepted order. */
	enableSessionMessages(): void {
		this.transaction(() => {
			for (const turn of this.queue.eventsWithoutSessionMessages())
				this.retainSessionMessage(turn);
		});
	}

	enableNap(isMain: (channelId: string) => boolean): void {
		this.naps = new DiscordNapRhythm(this.db, isMain);
	}

	planNap(
		now: number,
		processing: ReadonlySet<string> = new Set(),
	): DiscordNapPlan {
		const naps = this.naps;
		if (!naps) return {};
		return this.transaction(() =>
			this.paused || this.turns.active() ? {} : naps.plan(now, processing),
		);
	}

	enableThreadRest(quietMs: number): void {
		this.threadRhythm = new DiscordThreadRhythm(this.db, quietMs);
	}

	planThreadRest(now: number, processing: ReadonlySet<string>): ThreadRestPlan {
		if (!this.threadRhythm || this.paused || this.turns.active()) return {};
		return this.threadRhythm.plan(now, processing);
	}

	finishThreadRest(quiet: QuietThread): void {
		this.threadRhythm?.done(quiet);
	}

	finishNap(spellId: string, entered = false): void {
		const naps = this.naps;
		if (naps) this.transaction(() => naps.finishOffer(spellId, entered));
	}

	isNapping(): boolean {
		return this.naps?.isNapping() ?? false;
	}

	wakeFromNap(): boolean {
		const naps = this.naps;
		return naps ? this.transaction(() => naps.wake()) : false;
	}

	get paused(): boolean {
		return (
			this.db
				.prepare(
					"SELECT value FROM disca_discord_settings WHERE key = 'paused'",
				)
				.get()?.["value"] === "1"
		);
	}

	setPaused(paused: boolean): void {
		this.db
			.prepare(
				"UPDATE disca_discord_settings SET value = ? WHERE key = 'paused'",
			)
			.run(paused ? "1" : "0");
	}

	resumeIntake(discardThrough: string): void {
		this.transaction(() => {
			if (!this.paused) return;
			this.cursors.discardThrough(discardThrough);
			this.naps?.reset(Date.now());
			this.setPaused(false);
		});
	}

	catchUpFloor(): string | undefined {
		return this.cursors.floor();
	}
	bookmark(channelId: string): string | undefined {
		return this.cursors.get(channelId);
	}
	bookmarks(): ReadonlyMap<string, string> {
		return this.cursors.list();
	}
	baseline(channelId: string, messageId: string): void {
		this.cursors.baseline(channelId, messageId);
	}
	advanceBookmark(channelId: string, messageId: string): void {
		this.cursors.advance(channelId, messageId);
	}
	followSurface(channelId: string): void {
		this.cursors.follow(channelId);
	}
	followedSurfaces(): string[] {
		return this.cursors.followed();
	}

	markGatewayStarted(): void {
		this.db
			.prepare(
				"INSERT OR IGNORE INTO disca_discord_settings VALUES ('gateway_started', '1')",
			)
			.run();
	}

	saveRestartWake(target: RestartWakeTarget): void {
		this.db
			.prepare(
				"INSERT INTO disca_discord_settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
			)
			.run(RESTART_WAKE_KEY, JSON.stringify(target));
	}

	clearRestartWake(): void {
		this.db
			.prepare("DELETE FROM disca_discord_settings WHERE key = ?")
			.run(RESTART_WAKE_KEY);
	}

	consumeRestartWake(sessionMessages: boolean): boolean {
		return this.transaction(() => {
			const raw = this.db
				.prepare("SELECT value FROM disca_discord_settings WHERE key = ?")
				.get(RESTART_WAKE_KEY)?.["value"];
			if (typeof raw !== "string") return false;
			this.clearRestartWake();
			let target: RestartWakeTarget;
			try {
				target = JSON.parse(raw) as RestartWakeTarget;
			} catch {
				return false;
			}
			if (
				!target?.channelId ||
				!target.replyToMessageId ||
				!target.channelLabel
			)
				return false;
			const now = Date.now();
			const id = `restart-wake:${now}`;
			const turn: DiscordInboundTurn = {
				id,
				cause: "directed",
				audience: target.audience === "dm" ? "dm" : "room",
				actor: "participant",
				channelId: target.channelId,
				channelLabel: target.channelLabel,
				senderName: "System",
				sourceMessageId: id,
				replyToMessageId: target.replyToMessageId,
				body: "[You restarted and are back online. Say so where you were asked, and pick up anything you left for after the restart.]",
				receivedAt: new Date(now).toISOString(),
				context: [],
				attachments: [],
				handles: {},
			};
			if (this.paused) return false;
			if (this.alreadySeen(turn)) return false;
			const result = this.queue.enqueue(turn);
			if (result === "accepted") this.retainAdmission(turn, sessionMessages);
			return result === "accepted";
		});
	}

	beginCatchUpDiscovery(proposed: string): string | undefined {
		return this.transaction(() => this.cursors.beginDiscovery(proposed));
	}

	enrollCatchUpSurfaces(channels: Iterable<string>, cutoff: string): void {
		this.transaction(() => this.cursors.enroll(channels, cutoff));
	}

	get queued(): number {
		return this.queue.queued;
	}

	observe(channelId: string, now: number): void {
		this.db
			.prepare(`INSERT INTO disca_discord_activity VALUES (?, ?) ON CONFLICT(channel) DO UPDATE
      SET at = max(disca_discord_activity.at, excluded.at)`)
			.run(channelId, now);
	}

	lastInbound(channelId: string): number | undefined {
		const at = this.db
			.prepare("SELECT at FROM disca_discord_activity WHERE channel = ?")
			.get(channelId)?.["at"];
		return typeof at === "number" ? at : undefined;
	}

	enqueue(
		turn: DiscordInboundTurn,
		sessionMessages = false,
		bookmarkMessageId?: string,
	): Intake {
		return this.transaction(() => {
			if (this.paused) return "paused";
			if (this.alreadySeen(turn)) {
				if (bookmarkMessageId !== undefined)
					this.advanceBookmark(turn.channelId, bookmarkMessageId);
				return "duplicate";
			}
			const result = this.queue.enqueue(turn);
			if (result === "accepted") {
				this.retainAdmission(turn, sessionMessages);
				if (bookmarkMessageId !== undefined) {
					this.advanceBookmark(turn.channelId, bookmarkMessageId);
					this.threadActivity.record(turn);
				}
			}
			return result;
		});
	}

	/** Stage the range with its cursor; don't admit any wake until the scan completes. */
	enqueueCatchUp(
		turn: DiscordInboundTurn,
		sessionMessages: boolean,
		bookmarkMessageId = turn.sourceMessageId,
	): Exclude<Intake, "full"> {
		return this.transaction(() => {
			if (this.paused) return "paused";
			this.advanceBookmark(turn.channelId, bookmarkMessageId);
			if (this.alreadySeen(turn)) return "duplicate";
			this.queue.stageCatchUp(turn);
			this.retainAdmission(turn, sessionMessages);
			this.threadActivity.record(turn);
			return "accepted";
		});
	}

	finishCatchUp(channelId: string): void {
		this.transaction(() => this.queue.finishCatchUp(channelId));
	}

	private alreadySeen(turn: DiscordInboundTurn): boolean {
		return (
			this.queue.has(turn.id) ||
			this.messages.has(turn.id) ||
			this.queue.isDeleted(turn.sourceMessageId)
		);
	}

	private retainAdmission(
		turn: DiscordInboundTurn,
		sessionMessages: boolean,
	): void {
		if (sessionMessages) {
			this.retainSessionMessage(turn);
			const at = Date.parse(turn.receivedAt);
			const now = Date.now();
			if (Number.isFinite(at)) this.observe(turn.channelId, Math.min(at, now));
			this.naps?.observe(turn, now);
		}
	}

	claim(): DiscordTurn | undefined {
		return this.transaction(() => {
			if (this.paused) return undefined;
			const active = this.turns.active();
			if (active) return active;
			const triggers = this.queue.legacyTriggers();
			return triggers ? this.activate(triggers, false) : undefined;
		});
	}

	claimSession(now: number, processing: ReadonlySet<string>): SessionClaim {
		return this.transaction(() => {
			if (this.paused) return {};
			const active = this.turns.active();
			if (active) {
				const napWake = this.naps?.rejoin(active.requestId);
				return { turn: napWake ? { ...active, napWake } : active };
			}
			const naps = this.naps;
			// A claimed wake normally projects one channel. Before the nap wake is
			// sealed, project available passive root input from the other channels too.
			if (naps?.hasQualifiedWake(processing) && this.queued > 0) {
				const passive = this.messages.nextPassive(naps.isMain);
				if (passive) {
					this.messages.dispatch(passive.id);
					return { passive };
				}
			}
			const { triggers, readyAt } = this.queue.sessionTriggers(
				now,
				processing,
				(channelId) => this.lastInbound(channelId),
			);
			if (triggers) {
				const turn = this.activate(triggers, true);
				const napWake = naps?.claim(
					turn.requestId,
					turn.channelId,
					triggers
						.filter(({ actor }) => actor !== "sibling")
						.map(({ id }) => id),
					processing,
					(id) => this.messages.readyForWake(id, turn.requestId),
				);
				return { turn: napWake ? { ...turn, napWake } : turn };
			}
			return readyAt === undefined ? {} : { readyAt };
		});
	}

	complete(requestId: string): void {
		this.transaction(() => {
			const active = this.turns.active();
			if (active?.requestId === requestId) {
				this.naps?.settle(active.channelId, Date.now());
				this.threadRhythm?.spoke(active.channelId, Date.now());
			}
			this.queue.settle(requestId, "done");
			this.turns.clearOutput(requestId);
		});
	}

	/** Retire only a fully transcribed session wake with a definitive unanswered receipt. */
	miss(
		requestId: string,
		reason: string | undefined,
		receipts: DiscordReceipts,
	): boolean {
		return this.transaction(() => {
			const active = this.turns.active();
			if (
				!active?.sessionWake ||
				active.requestId !== requestId ||
				this.turns.final(requestId) ||
				this.turns.pendingIntermediate(requestId).length ||
				receipts.uncertain()
			)
				return false;
			const boundary = this.messages.boundary(requestId);
			if (
				boundary === undefined ||
				this.messages.next({ channelId: active.channelId, boundary })
			)
				return false;
			this.naps?.settle(active.channelId, Date.now());
			this.queue.settle(
				requestId,
				reason === "no_model" ? "missed_no_model" : "missed",
			);
			this.turns.clearOutput(requestId);
			this.db
				.prepare(
					"DELETE FROM disca_discord_settings WHERE key='terminal_hold' AND value=?",
				)
				.run(requestId);
			return true;
		});
	}

	get missed() {
		const row = this.db
			.prepare(`SELECT count(DISTINCT batch) AS total,
 count(DISTINCT CASE WHEN cause='directed' THEN batch END) AS directed,
 count(DISTINCT CASE WHEN state='missed_no_model' THEN batch END) AS unavailable
 FROM disca_discord_events WHERE state IN ('missed','missed_no_model')`)
			.get();
		return {
			total: Number(row?.["total"]),
			directed: Number(row?.["directed"]),
			unavailable: Number(row?.["unavailable"]),
		};
	}

	discardTerminal(requestId: string): void {
		this.transaction(() => {
			const active = this.turns.active();
			if (
				active?.requestId !== requestId ||
				this.turns.terminalHold() !== requestId
			) {
				throw new Error(
					"The requested Discord turn is not held for a terminal failure.",
				);
			}
			this.naps?.settle(active.channelId, Date.now());
			this.queue.settle(requestId, "discarded");
			this.turns.clearOutput(requestId);
			this.turns.recordDiscard(requestId);
		});
	}

	route(handle: string): DiscordMessageRoute {
		const route = this.routes.findHandle(handle);
		if (!route) throw new Error(`Unknown Discord message handle ${handle}.`);
		if (this.queue.isDeleted(route.messageId))
			throw new Error(`The message for ${handle} was deleted.`);
		return route;
	}

	edit(
		messageId: string,
		{ body, attachments, siblingName, ownerDmText }: DiscordPendingMessageEdit,
	): boolean {
		const revise = (turn: DiscordInboundTurn) => {
			if (turn.sourceMessageId === messageId) {
				turn.body = body;
				turn.attachments = attachments;
				if (siblingName && turn.actor === "sibling")
					turn.senderName = siblingName;
			}
			for (const item of turn.context) {
				if (item.messageId !== messageId) continue;
				item.body = body;
				item.files = attachments;
				if (siblingName) item.senderName = siblingName;
			}
		};
		return this.transaction(() => {
			const revoked = this.queue.revokeOwnerPost(messageId, ownerDmText);
			const edited = this.queue.revisePending(messageId, revise);
			const reconciled = this.messages.reconcile(messageId, (payload) => {
				revise(payload.source);
				payload.message.senderName = payload.source.senderName;
				payload.message.text = buildDiscordSessionText(
					payload.source,
					buildDiscordRoutes([payload.source], this.routes),
				);
				return payload;
			});
			return revoked || edited || reconciled;
		});
	}

	remove(messageId: string): boolean {
		this.removeReaction(messageId);
		return this.forgetPending(messageId, "deleted");
	}

	addReaction(reaction: DiscordReaction): void {
		this.transaction(() => {
			if (!this.queue.isDeleted(reaction.messageId))
				this.reactions.add(reaction);
		});
	}

	removeReaction(messageId: string, emoji?: string, userId?: string): void {
		this.reactions.remove(messageId, emoji, userId);
	}

	withdraw(messageId: string): boolean {
		return this.forgetPending(messageId, "withdrawn");
	}

	private forgetPending(
		messageId: string,
		kind: "deleted" | "withdrawn",
	): boolean {
		return this.transaction(() => {
			// An unmarked edit may arrive before a buffered create. Withdrawal must not
			// tombstone an unseen ID as though Discord had deleted the underlying post.
			if (kind === "deleted") this.queue.recordDeletion(messageId);
			else if (!this.queue.has(messageId) && !this.messages.has(messageId))
				return false;
			const revoked = this.queue.revokeOwnerPost(messageId);
			const removed = this.queue.removePending(messageId);
			const forgetQuote = (turn: DiscordInboundTurn) => {
				for (const node of [turn, ...turn.context]) {
					if (
						node.reply &&
						"parentId" in node.reply &&
						node.reply.parentId === messageId
					)
						node.reply = {
							missing: kind === "deleted" ? "deleted" : "unavailable",
						};
				}
				turn.context = turn.context.filter(
					(item) => item.messageId !== messageId,
				);
				const handles = { ...turn.handles };
				delete handles[messageId];
				turn.handles = handles;
			};
			const revised = this.queue.revisePending(messageId, forgetQuote);
			const reconciled = this.messages.reconcile(messageId, (payload) => {
				if (
					payload.source.sourceMessageId === messageId ||
					payload.source.replyToMessageId === messageId
				)
					return undefined;
				forgetQuote(payload.source);
				payload.message.text = buildDiscordSessionText(
					payload.source,
					buildDiscordRoutes([payload.source], this.routes),
				);
				return payload;
			});
			return revoked || removed || revised || reconciled;
		});
	}

	close(): void {
		this.db.close();
	}

	private activate(
		turns: DiscordInboundTurn[],
		sessionWake: boolean,
	): DiscordTurn {
		const first = turns[0];
		if (!first) throw new Error("Empty Discord wake");
		const requestId = `discord:${first.id}`;
		for (const turn of turns) turn.actor = this.verifiedActor(turn);
		const promptTurns = selectDiscordContext(
			turns,
			(messageId) => this.routes.findMessage(messageId) !== undefined,
		);
		const routes = buildDiscordRoutes(promptTurns, this.routes);
		const hints =
			first.audience === "room"
				? this.threadActivity.take(first.channelId)
				: undefined;
		const prompt = sessionWake
			? buildDiscordWake(promptTurns, routes, hints)
			: buildDiscordBatchPrompt(promptTurns, routes, hints);
		const turn: DiscordTurn = {
			requestId,
			channelId: first.channelId,
			audience: first.audience,
			cause: first.cause,
			prompt,
			...(sessionWake ? { sessionWake: true as const } : {}),
		};
		this.turns.activate(turn);
		this.queue.activate(requestId, turns);
		if (sessionWake) {
			this.retainReactions(requestId, first);
			const history = new DiscordReplyHistory();
			this.messages.seal(requestId, first.channelId, (source) =>
				buildDiscordSessionText(
					source,
					buildDiscordRoutes([source], this.routes),
					history,
				),
			);
		}
		return turn;
	}

	/** One entry in the conversation, so later turns, recall and journals know it too. */
	private retainReactions(requestId: string, turn: DiscordInboundTurn): void {
		const reactions = this.reactions.take(turn.channelId);
		if (!reactions.length) return;
		this.messages.retainReactions({
			id: `reactions:${requestId}`,
			channelId: turn.channelId,
			channelLabel: turn.channelLabel,
			audience: turn.audience,
			senderName: "Reactions",
			receivedAt: new Date().toISOString(),
			text: buildReactionText(
				reactions.map((reaction) => ({
					...reaction,
					handle: this.routes.getOrCreate(reaction).handle,
				})),
			),
		});
	}

	private retainSessionMessage(turn: DiscordInboundTurn): void {
		const transcript = {
			...turn,
			context: turn.context.filter((item) => item.kind === "reply"),
		};
		delete transcript.ownerDmText;
		if (turn.actor === "sibling") {
			transcript.handles = {
				...transcript.handles,
				[turn.sourceMessageId]: {
					channelId: turn.channelId,
					messageId: turn.sourceMessageId,
				},
			};
		}
		const routes = buildDiscordRoutes([transcript], this.routes);
		this.messages.retain({
			source: transcript,
			message: {
				id: turn.id,
				channelId: turn.channelId,
				senderName: turn.senderName,
				receivedAt: turn.receivedAt,
				channelLabel: turn.channelLabel,
				audience: turn.audience,
				actor: this.verifiedActor(turn),
				...(turn.actorId === undefined ? {} : { actorId: turn.actorId }),
				text: buildDiscordSessionText(transcript, routes),
			},
		});
	}

	private verifiedActor(turn: DiscordInboundTurn): DiscordInboundTurn["actor"] {
		return turn.actor === "owner" &&
			(!this.config.ownerId || turn.actorId !== this.config.ownerId)
			? "participant"
			: turn.actor;
	}

	private transaction<T>(work: () => T): T {
		return writeDiscordState(this.db, work);
	}
}
