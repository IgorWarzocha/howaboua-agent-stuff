import { isDeepStrictEqual } from "node:util";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Static } from "@earendil-works/pi-schema";
import type { ContextSharingService } from "@howaboua/pi-agent-comms/context-sharing";
import { boardSessionRef } from "@howaboua/agent-comms-core";
import type { AttachmentNotes } from "./attachment-routing.js";
import {
	assertHubBoardAttachable,
	type AttachmentPlan,
	attachmentOwner,
	attachmentRoutes,
	canonicalContextIdentity,
	checkDetachment,
	checkIdentity,
	checkPlan,
	DETACHED,
	Detachment,
	detachment,
	Identity,
	isHubBoardPlan,
	OWNER,
} from "./attachment-protocol.js";
import type { AgentBoard } from "./board/host.js";
import {
	type BoardBinding,
	canonicalBoardBinding,
	readHubPin,
} from "./board/records.js";
import { sendPolicyMessage } from "./delivery.js";
import { NOTES_UNAVAILABLE } from "./notes-discovery.js";

function attachmentMessage(
	controllerContextAgent?: string,
	boardAgent?: string,
) {
	return {
		customType: "herdr-agent-attachment",
		content: [
			...(controllerContextAgent
				? [
						`Controller notes/history: ${controllerContextAgent}; own context unchanged`,
					]
				: []),
			...(boardAgent ? [`Shared board: ${boardAgent}`] : []),
		].join("\n"),
		display: true,
	};
}

function detachmentMessage(
	controllerContextAgent?: string,
	board?: BoardBinding,
	detachedHubBoardId?: string,
) {
	return {
		customType: "herdr-agent-detachment",
		content: [
			...(controllerContextAgent
				? [
						`Detached controller: ${controllerContextAgent}; checkpoints read-only, history unavailable; own context unchanged`,
					]
				: []),
			...(board
				? [`Board restored: ${board.boardId} as ${board.agentName}`]
				: detachedHubBoardId
					? [`Board detached: ${detachedHubBoardId}`]
					: []),
		].join("\n"),
		display: true,
	};
}

function sameBoard(left: BoardBinding, right: BoardBinding) {
	return isDeepStrictEqual(
		canonicalBoardBinding(left),
		canonicalBoardBinding(right),
	);
}

function assertHubBoardJoin(
	boardJoin: unknown,
	hubId: string,
	boardId: string,
	targetSessionId: string,
): string {
	if (boardJoin === null)
		throw new Error(
			"Board not shared. Enable Board in Agent Comms on the target",
		);
	const expectedSessionRef = boardSessionRef(boardId, "pi", targetSessionId);
	if (
		!boardJoin ||
		typeof boardJoin !== "object" ||
		!("hubId" in boardJoin) ||
		boardJoin.hubId !== hubId ||
		!("boardId" in boardJoin) ||
		boardJoin.boardId !== boardId ||
		!("sessionRef" in boardJoin) ||
		boardJoin.sessionRef !== expectedSessionRef
	)
		throw new Error(
			"Target did not join the expected Hub board for this Pi session",
		);
	return expectedSessionRef;
}

/** Validates and commits attachment membership in the settled target session. */
export class AttachmentTarget {
	private readonly pi: ExtensionAPI;
	private readonly board: AgentBoard;
	private readonly getService: () => ContextSharingService | undefined;
	private readonly notes: AttachmentNotes;
	constructor(
		pi: ExtensionAPI,
		board: AgentBoard,
		getService: () => ContextSharingService | undefined,
		notes: AttachmentNotes,
	) {
		this.pi = pi;
		this.board = board;
		this.getService = getService;
		this.notes = notes;
	}
	async context(ctx: ExtensionContext, target: boolean) {
		const service = this.getService();
		if (!service?.inspectAttachment || !service.retainAttachmentIdentity)
			throw new Error(NOTES_UNAVAILABLE);
		const identity = await service.inspectAttachment(ctx, target);
		if (!identity || !checkIdentity(identity))
			throw new Error(
				"Context attachment needs Notes continuity in both sessions",
			);
		return identity as Static<typeof Identity>;
	}
	retainIdentity(ctx: ExtensionContext) {
		const service = this.getService();
		if (!service?.retainAttachmentIdentity) throw new Error(NOTES_UNAVAILABLE);
		return service.retainAttachmentIdentity(ctx);
	}
	private async inspect(ctx: ExtensionContext) {
		if (!ctx.isIdle()) throw new Error("Attach only after the target settles");
		if (!ctx.sessionManager.getSessionFile())
			throw new Error("Attachment requires a saved target session");
		let context: Static<typeof Identity> | undefined;
		let contextError: string | undefined;
		let boardError: string | undefined;
		try {
			context = await this.context(ctx, true);
			if (
				attachmentRoutes(ctx).some((route) => route.plan.context) ||
				ctx.sessionManager
					.getEntries()
					.some(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "herdr-context-child" &&
							(entry.data as { threadId?: unknown } | undefined)?.threadId ===
								context?.threadId,
					)
			)
				throw new Error("Target already controls a context family");
		} catch (error) {
			context = undefined;
			contextError = String(error);
		}
		try {
			this.board.membership.inspectAttachment(ctx);
		} catch (error) {
			boardError = String(error);
		}
		const hubPin = readHubPin(ctx);
		const boardState = this.board.state(ctx);
		const boardServerMode = this.board.serverEnabled(ctx);
		const boardHubDisabled =
			boardState.status === "off" ||
			(boardState.status === "unavailable" && !boardServerMode);
		const boardHasMessages = ctx.sessionManager
			.getEntries()
			.some(
				(entry) =>
					entry.type === "message" &&
					["user", "assistant"].includes(entry.message.role),
			);
		return {
			sessionId: ctx.sessionManager.getSessionId(),
			board: this.board.binding(ctx),
			boardState,
			boardHubPinned: hubPin !== undefined,
			boardServerMode,
			...(hubPin
				? { boardHubPin: { hubId: hubPin.hubId, boardId: hubPin.boardId } }
				: {}),
			boardHasMessages,
			...(boardHubDisabled ? { boardHubDisabled: true } : {}),
			...(context ? { context, notes: await this.notes.export(ctx) } : {}),
			...(contextError ? { contextError } : {}),
			...(boardError ? { boardError } : {}),
		};
	}
	async handle(
		ctx: ExtensionContext,
		input: unknown,
		signal?: AbortSignal,
	): Promise<unknown> {
		signal?.throwIfAborted();
		if (!input || typeof input !== "object" || !("operation" in input))
			throw new Error("Invalid attachment request");
		if (input.operation === "attach-inspect") return this.inspect(ctx);
		if (input.operation === "attachment-export-notes") {
			if (
				!("plan" in input) ||
				!checkPlan(input.plan) ||
				!isDeepStrictEqual(attachmentOwner(ctx), input.plan)
			)
				throw new Error("Invalid checkpoint owner");
			return this.notes.export(ctx);
		}
		if (input.operation === "detach-commit")
			return this.commitDetach(ctx, input, signal);
		if (
			input.operation !== "attach-commit" ||
			!("plan" in input) ||
			!checkPlan(input.plan)
		)
			throw new Error("Invalid attachment request");
		const plan = input.plan as AttachmentPlan;
		const hubBoard =
			plan.board && isHubBoardPlan(plan.board) ? plan.board : undefined;
		const nativeBoard =
			plan.board && !isHubBoardPlan(plan.board) ? plan.board : undefined;
		const boardNonce =
			"boardNonce" in input && typeof input.boardNonce === "string"
				? input.boardNonce
				: undefined;
		if (plan.board) this.board.requireAvailable();
		if (hubBoard && !boardNonce)
			throw new Error("Hub board attachment requires a fresh proof nonce");
		if (
			(!plan.context && !plan.board) ||
			plan.controllerSessionId === plan.targetSessionId ||
			(plan.context &&
				(plan.context.controller.threadId !== plan.controllerSessionId ||
					plan.context.target.threadId !== plan.targetSessionId ||
					!(
						plan.context.alias === `/${plan.targetSessionId}` ||
						plan.context.alias.startsWith(
							`${plan.context.controller.agentName}/`,
						)
					) ||
					!(
						plan.context.controllerAlias === `/${plan.controllerSessionId}` ||
						plan.context.controllerAlias.startsWith(
							`${plan.context.target.agentName}/`,
						)
					))) ||
			(nativeBoard &&
				(nativeBoard.controller.sessionId !== plan.controllerSessionId ||
					nativeBoard.previous.sessionId !== plan.targetSessionId ||
					!(
						sameBoard(nativeBoard.desired, {
							...nativeBoard.controller,
							sessionId: plan.targetSessionId,
							agentName: `/${plan.targetSessionId}`,
							parentSessionId: plan.controllerSessionId,
							upstream: plan.upstream,
						}) ||
						(isDeepStrictEqual(nativeBoard.desired, {
							...nativeBoard.controller,
							agentName: nativeBoard.desired.agentName,
							upstream: plan.upstream,
						}) &&
							nativeBoard.desired.agentName.startsWith(
								`${nativeBoard.controller.agentName}/`,
							))
					)))
		)
			throw new Error("Invalid attachment identities or routes");
		if (
			!ctx.isIdle() ||
			ctx.sessionManager.getSessionId() !== plan.targetSessionId
		)
			throw new Error("Target changed or started work. Retry attach once idle");
		const owner = attachmentOwner(ctx);
		if (owner && detachment(ctx, owner))
			throw new Error("Attachment was detached; reattachment is unsupported");
		if (owner && !isDeepStrictEqual(owner, plan))
			throw new Error(
				"Target already attached. Cannot change controller or attachment choices",
			);
		let boardJoin: unknown;
		if (!owner) {
			const current = await this.inspect(ctx);
			if (
				plan.context &&
				(!current.context ||
					!isDeepStrictEqual(
						current.context,
						canonicalContextIdentity(plan.context.target),
					))
			)
				throw new Error(
					current.contextError ?? "Target context changed during attachment",
				);
			if (plan.board && current.boardError) throw new Error(current.boardError);
			if (nativeBoard && !sameBoard(current.board, nativeBoard.previous))
				throw new Error("Target board changed during attachment");
			if (nativeBoard && readHubPin(ctx))
				throw new Error("Run /board detach before attaching to a native Board");
			if (nativeBoard && this.board.serverEnabled(ctx))
				throw new Error(
					"Target is in server Board mode; switch it to /board on before attaching to a native Board",
				);
			if (hubBoard)
				assertHubBoardAttachable(current, hubBoard.hubId, hubBoard.boardId);
			// Authentication completes before either membership mutation.
			if (plan.context) {
				await this.notes.verify(
					ctx,
					plan.context.controllerNotes,
					plan.context.controller,
				);
				this.notes.validate(plan.context.targetNotes, plan.context.target);
			}
			if (plan.context) {
				const identity = await this.context(ctx, true);
				signal?.throwIfAborted();
				if (
					!ctx.isIdle() ||
					ctx.sessionManager.getSessionId() !== plan.targetSessionId ||
					!isDeepStrictEqual(
						identity,
						canonicalContextIdentity(plan.context.target),
					) ||
					(nativeBoard &&
						!sameBoard(this.board.binding(ctx), nativeBoard.previous))
				)
					throw new Error("Target changed. Retry attach once idle");
			}
			signal?.throwIfAborted();
			if (
				!ctx.isIdle() ||
				ctx.sessionManager.getSessionId() !== plan.targetSessionId
			)
				throw new Error("Target changed. Retry attach once idle");
			if (hubBoard && boardNonce) {
				boardJoin = await this.board.handle(
					ctx,
					{
						operation: "board-join",
						hubId: hubBoard.hubId,
						boardId: hubBoard.boardId,
						nonce: boardNonce,
					},
					signal,
				);
				assertHubBoardJoin(
					boardJoin,
					hubBoard.hubId,
					hubBoard.boardId,
					plan.targetSessionId,
				);
				if (plan.context) {
					const identityAfterJoin = await this.context(ctx, true);
					signal?.throwIfAborted();
					if (
						!isDeepStrictEqual(
							identityAfterJoin,
							canonicalContextIdentity(plan.context.target),
						)
					)
						throw new Error("Target changed. Retry attach once idle");
				}
				signal?.throwIfAborted();
				if (
					!ctx.isIdle() ||
					ctx.sessionManager.getSessionId() !== plan.targetSessionId
				)
					throw new Error("Target changed. Retry attach once idle");
			} else if (nativeBoard) {
				this.board.membership.commitAttachment(
					ctx,
					nativeBoard.previous,
					nativeBoard.desired,
				);
			}
			if (plan.context) this.retainIdentity(ctx);
			this.pi.appendEntry(OWNER, plan);
			const joinedAgent =
				boardJoin &&
				typeof boardJoin === "object" &&
				"sessionRef" in boardJoin &&
				typeof boardJoin.sessionRef === "string"
					? boardJoin.sessionRef
					: nativeBoard?.desired.agentName;
			sendPolicyMessage(
				this.pi,
				attachmentMessage(plan.context?.controllerAlias, joinedAgent),
				{ triggerTurn: false },
			);
		} else {
			if (
				plan.context &&
				!isDeepStrictEqual(
					await this.context(ctx, false),
					canonicalContextIdentity(plan.context.target),
				)
			)
				throw new Error(NOTES_UNAVAILABLE);
			if (hubBoard && boardNonce) {
				boardJoin = await this.board.handle(
					ctx,
					{
						operation: "board-join",
						hubId: hubBoard.hubId,
						boardId: hubBoard.boardId,
						nonce: boardNonce,
					},
					signal,
				);
				assertHubBoardJoin(
					boardJoin,
					hubBoard.hubId,
					hubBoard.boardId,
					plan.targetSessionId,
				);
			} else if (
				nativeBoard &&
				!sameBoard(this.board.binding(ctx), {
					...nativeBoard.desired,
					sessionId: plan.targetSessionId,
					parentSessionId: plan.controllerSessionId,
				})
			)
				throw new Error("Attached board changed; resolve the target again");
		}
		if (nativeBoard) await this.board.refresh(ctx);
		if (ctx.sessionManager.getSessionId() !== plan.targetSessionId)
			throw new Error(
				"Target switched sessions after attach. Resume the original target and retry",
			);
		return hubBoard ? { plan, boardJoin } : plan;
	}
	private async commitDetach(
		ctx: ExtensionContext,
		input: unknown,
		signal?: AbortSignal,
	) {
		if (!checkDetachment(input)) throw new Error("Invalid detach request");
		const requested = input as Static<typeof Detachment>;
		if (requested.board) this.board.requireAvailable();
		const { plan } = requested;
		if (
			!isDeepStrictEqual(attachmentOwner(ctx), plan) ||
			ctx.sessionManager.getSessionId() !== plan.targetSessionId ||
			!ctx.isIdle()
		)
			throw new Error("Detach requires the original settled target session");
		if (
			(!requested.context && !requested.board) ||
			(requested.context && !plan.context) ||
			(requested.board && !plan.board)
		)
			throw new Error("Invalid detach choices");
		const previous = detachment(ctx, plan);
		if (requested.context && plan.context) {
			if (
				!isDeepStrictEqual(
					await this.context(ctx, false),
					canonicalContextIdentity(plan.context.target),
				)
			)
				throw new Error("Target context changed before detach");
			await this.notes.verify(
				ctx,
				requested.context,
				plan.context.controller,
				true,
			);
		}
		const ownNotes = requested.context
			? await this.notes.export(ctx)
			: undefined;
		if (ownNotes) this.notes.checkTransport(ownNotes);
		signal?.throwIfAborted();
		if (
			!ctx.isIdle() ||
			ctx.sessionManager.getSessionId() !== plan.targetSessionId ||
			!isDeepStrictEqual(attachmentOwner(ctx), plan)
		)
			throw new Error("Target changed. Retry detach once idle");
		const hubBoard =
			plan.board && isHubBoardPlan(plan.board) ? plan.board : undefined;
		const nativeBoard =
			plan.board && !isHubBoardPlan(plan.board) ? plan.board : undefined;
		if (requested.board && !previous?.board) {
			if (hubBoard) await this.board.detachTarget(ctx);
			else if (nativeBoard)
				this.board.membership.detachTarget(
					ctx,
					nativeBoard.desired,
					nativeBoard.previous,
				);
		}
		this.pi.appendEntry(DETACHED, { ...previous, ...requested });
		const contextAlias =
			requested.context && !previous?.context
				? plan.context?.controllerAlias
				: undefined;
		const restoredBoard =
			requested.board && !previous?.board ? nativeBoard?.previous : undefined;
		const detachedHubBoardId =
			requested.board && !previous?.board ? hubBoard?.boardId : undefined;
		if (contextAlias || restoredBoard || detachedHubBoardId)
			sendPolicyMessage(
				this.pi,
				detachmentMessage(contextAlias, restoredBoard, detachedHubBoardId),
				{ triggerTurn: false },
			);
		if (nativeBoard && requested.board) await this.board.refresh(ctx);
		if (ctx.sessionManager.getSessionId() !== plan.targetSessionId)
			throw new Error("Target changed after detach; resume it and retry");
		return { detached: true, ...(ownNotes ? { notes: ownNotes } : {}) };
	}
}
