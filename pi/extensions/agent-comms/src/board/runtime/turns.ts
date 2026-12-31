import { randomUUID } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { sendPolicyMessage } from "../delivery.js";
import { type BoardBinding, binding } from "../identity.js";
import type { BoardEnvelope } from "../protocol.js";
import {
	BoardExternalAdmission,
	externalNotice,
} from "./external-admission.js";
import type { HubDeliveryEntry } from "./server-client.js";

type ActiveEnvelope = Extract<BoardEnvelope, { operation: "board-active" }>;
type NoticeEnvelope = Extract<BoardEnvelope, { operation: "board-notify" }>;

function postMessageContent(payload: {
	message_id: string;
	thread_id: string;
	author?: string;
	channel_name?: string;
	text_preview?: string;
	truncated?: boolean;
}) {
	return `Board post ${JSON.stringify(payload)}`;
}

/** Turn IDs are transient capabilities. A stale snapshot cannot reach a later turn. */
export class BoardTurns {
	private current: { ctx: ExtensionContext; turnId: string } | undefined;
	private readonly external: BoardExternalAdmission;
	private readonly seen: (ctx: ExtensionContext, ids: string[]) => void;
	private readonly readSeen: (ctx: ExtensionContext) => readonly string[];
	private readonly pi: ExtensionAPI;
	readonly active = new Map<string, { sessionId: string; turnId: string }>();
	constructor(
		pi: ExtensionAPI,
		register: (
			ctx: ExtensionContext,
			request: ActiveEnvelope,
		) => Promise<unknown>,
		availability: (ctx: ExtensionContext, error?: unknown) => void,
		seen: (ctx: ExtensionContext, ids: string[]) => void,
		readSeen: (ctx: ExtensionContext) => readonly string[],
		isActive: (ctx: ExtensionContext) => boolean = (ctx) =>
			binding(ctx).enabled,
		isNative: (ctx: ExtensionContext) => boolean = (ctx) =>
			binding(ctx).enabled,
	) {
		this.pi = pi;
		this.seen = seen;
		this.readSeen = readSeen;
		this.external = new BoardExternalAdmission(pi, readSeen, seen);
		pi.on("session_start", () => {
			this.current = undefined;
			this.active.clear();
		});
		pi.on("agent_start", async (_event, ctx) => {
			if (!isActive(ctx)) return;
			const turnId = randomUUID();
			this.current = { ctx, turnId };
			if (!isNative(ctx)) return;
			const own = binding(ctx);
			try {
				await register(ctx, { operation: "board-active", caller: own, turnId });
				availability(ctx);
			} catch (error) {
				availability(ctx, error);
			}
		});
		const stop = async () => {
			const current = this.current;
			this.current = undefined;
			if (!current || !isNative(current.ctx)) return;
			try {
				await register(current.ctx, {
					operation: "board-active",
					caller: binding(current.ctx),
					turnId: null,
					previousTurnId: current.turnId,
				});
			} catch {
				/* No retry or delayed removal may affect a later turn. */
			}
		};
		pi.on("agent_end", stop);
		pi.on("agent_settled", stop);
		pi.on("session_shutdown", async () => {
			await stop();
			this.active.clear();
		});
		this.deliver = (ctx, request) => {
			const current = this.current;
			const wake = request.turnId === null;
			const direct = request.direct ?? !externalNotice(request.notice);
			if (wake && !direct) return false;
			if (
				wake
					? current || !ctx.isIdle() || externalNotice(request.notice)
					: !current || current.turnId !== request.turnId || ctx.isIdle()
			)
				return false;
			const own = binding(ctx);
			if (
				!own.enabled ||
				own.boardId !== request.boardId ||
				own.sessionId !== request.sessionId ||
				own.agentName !== request.target
			)
				return false;
			if (externalNotice(request.notice))
				return (
					readSeen(ctx).includes(request.notice.message_id) ||
					this.external.stage(request.notice, direct)
				);
			const {
				message_id,
				channel_name,
				author,
				thread_id,
				text_preview,
				truncated,
			} = request.notice;
			// No await between the idle/turn check and delivery.
			sendPolicyMessage(
				pi,
				{
					customType: "shepherdr-board-post",
					content: postMessageContent({
						message_id,
						channel_name,
						author,
						thread_id,
						text_preview,
						truncated,
					}),
					display: true,
				},
				wake ? { triggerTurn: true } : { deliverAs: "steer" },
			);
			seen(ctx, [request.notice.message_id]);
			return true;
		};
	}
	readonly deliver: (ctx: ExtensionContext, request: NoticeEnvelope) => boolean;
	deliverHubDirect(
		ctx: ExtensionContext,
		entry: HubDeliveryEntry,
		canWake: boolean,
	): boolean {
		if (entry.direct !== true) return false;
		if (this.readSeen(ctx).includes(entry.message_id)) return true;
		const current = this.current;
		const activeTurn = Boolean(current && !ctx.isIdle());
		const idleWake = !current && ctx.isIdle() && canWake;
		if (!activeTurn && !idleWake) return false;
		// No await between the idle/turn check and delivery.
		sendPolicyMessage(
			this.pi,
			{
				customType: "shepherdr-board-post",
				content: postMessageContent({
					message_id: entry.message_id,
					thread_id: entry.thread_id,
					...(entry.author ? { author: entry.author } : {}),
				}),
				display: true,
			},
			idleWake ? { triggerTurn: true } : { deliverAs: "steer" },
		);
		this.seen(ctx, [entry.message_id]);
		return true;
	}
	deliverIdleExternal(ctx: ExtensionContext, notice: NoticeEnvelope["notice"]) {
		this.external.deliverIdle(ctx, notice);
	}
	register(caller: BoardBinding, request: ActiveEnvelope) {
		if (request.turnId)
			this.active.set(caller.agentName, {
				sessionId: caller.sessionId,
				turnId: request.turnId,
			});
		else if (
			this.active.get(caller.agentName)?.turnId === request.previousTurnId
		)
			this.active.delete(caller.agentName);
	}
}
