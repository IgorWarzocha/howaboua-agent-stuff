import { randomUUID } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
	SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { admitCustomTurn } from "./custom-turn-admission.js";
import {
	CODEX_DEVELOPER_MESSAGE_TYPE,
	CUSTOM_DEVELOPER_DETAILS_KEY,
	isDeveloperMessageRequest,
	type CodexDeveloperCustomMessage,
	type CodexDeveloperMessageDetails,
} from "./contract.js";

import {
	developerMessageId,
	PENDING_DEVELOPER_MESSAGE_TYPE,
	restorePendingDeveloperMessages,
} from "./journal.js";

interface DeveloperMessageBrokerPolicy {
	isActive(ctx: ExtensionContext): boolean;
	ownsRestore(): boolean;
	ownsDelivery(ctx: ExtensionContext | undefined): boolean;
}

export function createDeveloperMessageBroker(
	pi: ExtensionAPI,
	{ isActive, ownsRestore, ownsDelivery }: DeveloperMessageBrokerPolicy,
) {
	let currentContext: ExtensionContext | undefined;
	let registered = true;
	let inFlightSteers: Array<{
		id: string;
		sessionId: string;
		message: CodexDeveloperCustomMessage;
	}> = [];
	const start = (event: SessionStartEvent, ctx: ExtensionContext) => {
		if (!registered) return;
		currentContext = ctx;
		inFlightSteers = [];
		if (ownsRestore()) restorePendingDeveloperMessages(pi, event, ctx);
	};
	const end = (ctx: ExtensionContext) => {
		if (!registered || inFlightSteers.length === 0) return;
		const sessionId = ctx.sessionManager.getSessionId();
		const candidates = inFlightSteers.filter(
			(item) => item.sessionId === sessionId,
		);
		inFlightSteers = [];
		if (candidates.length === 0) return;
		const delivered = new Set(
			ctx.sessionManager
				.getBranch()
				.flatMap((entry) =>
					entry.type === "custom_message" ? [developerMessageId(entry)] : [],
				),
		);
		let preserved = 0;
		for (const item of candidates) {
			if (delivered.has(item.id)) continue;
			pi.sendMessage<object>(item.message, {
				deliverAs: "nextTurn",
				triggerTurn: false,
			});
			preserved += 1;
		}
		if (preserved > 0)
			ctx.ui.notify(
				`Preserved ${preserved} pending ${preserved === 1 ? "message" : "messages"} from the interrupted turn for your next message.`,
				"info",
			);
	};
	const deliver = (value: unknown) => {
		const ctx = currentContext;
		if (
			!registered ||
			!ownsDelivery(ctx) ||
			!isDeveloperMessageRequest(value) ||
			value.outcome
		)
			return;
		if (!ctx || !isActive(ctx)) {
			value.outcome = {
				ok: false,
				reason: "unavailable",
				error:
					"Developer messages require an active provider route that supports them",
			};
			return;
		}
		try {
			const metadata: CodexDeveloperMessageDetails = {
				protocol: 1,
				id: randomUUID(),
			};
			const deferred = value.options?.deliverAs === "nextTurn";
			const message = value.message
				? {
						...value.message,
						details: {
							...value.message.details,
							[CUSTOM_DEVELOPER_DETAILS_KEY]: metadata,
						},
					}
				: {
						customType: CODEX_DEVELOPER_MESSAGE_TYPE,
						content: value.content,
						display: true,
						details: metadata,
					};
			// nextTurn only queues context, even when the caller also sets triggerTurn.
			const preparation =
				!deferred && value.options?.triggerTurn
					? admitCustomTurn(pi, ctx)
					: undefined;
			if (deferred || preparation) {
				// Journal metadata is not conversation: it cannot stale Notes before admission.
				pi.appendEntry(PENDING_DEVELOPER_MESSAGE_TYPE, {
					protocol: 1,
					sessionId: ctx.sessionManager.getSessionId(),
					message,
					queued: deferred,
				});
			}
			if (preparation) {
				const sessionId = ctx.sessionManager.getSessionId();
				void preparation
					.then(() => {
						if (
							currentContext !== ctx ||
							!ownsDelivery(ctx) ||
							ctx.sessionManager.getSessionId() !== sessionId
						)
							throw new Error("Session changed before message delivery");
						pi.sendMessage<object>(message, value.options);
					})
					.catch((error) => {
						// A replacement owner restores the durable message; old ctx is invalid.
						if (currentContext === ctx)
							ctx.ui.notify(
								`Message remains pending: ${String(error)}. Retry rollover or reload the session.`,
								"error",
							);
					});
			} else {
				const steeringActive =
					!deferred &&
					!ctx.isIdle() &&
					value.options?.triggerTurn !== false &&
					value.options?.deliverAs !== "followUp";
				if (steeringActive)
					inFlightSteers.push({
						id: metadata.id,
						sessionId: ctx.sessionManager.getSessionId(),
						message,
					});
				pi.sendMessage<object>(
					message,
					deferred
						? { ...value.options, triggerTurn: false, deliverAs: "nextTurn" }
						: value.options,
				);
			}
			value.outcome = { ok: true };
		} catch (error) {
			value.outcome = {
				ok: false,
				reason: "delivery",
				error: error instanceof Error ? error.message : String(error),
			};
		}
	};
	return {
		start,
		end,
		deliver,
		dispose() {
			registered = false;
			currentContext = undefined;
			inFlightSteers = [];
		},
	};
}
