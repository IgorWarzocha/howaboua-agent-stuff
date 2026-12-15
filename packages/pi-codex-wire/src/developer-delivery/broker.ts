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
	const inFlightSteers = new Set<string>();
	const start = (event: SessionStartEvent, ctx: ExtensionContext) => {
		if (!registered) return;
		currentContext = ctx;
		inFlightSteers.clear();
		if (ownsRestore()) restorePendingDeveloperMessages(pi, event, ctx);
	};
	const settle = (ctx: ExtensionContext) => {
		if (!registered || !inFlightSteers.size) return;
		// Pi can drain steers after agent_end or retain them across cancellation.
		// Absence from history never transfers queue ownership back to Wire.
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom_message") continue;
			const id = developerMessageId(entry);
			if (id) inFlightSteers.delete(id);
		}
		const unconfirmed = inFlightSteers.size;
		inFlightSteers.clear();
		if (unconfirmed > 0)
			ctx.ui.notify(
				`Could not confirm delivery of ${unconfirmed} developer ${unconfirmed === 1 ? "message" : "messages"}. Pi may still deliver ${unconfirmed === 1 ? "it" : "them"} on the next turn.`,
				"warning",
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
				pi.sendMessage<object>(
					message,
					deferred
						? { ...value.options, triggerTurn: false, deliverAs: "nextTurn" }
						: value.options,
				);
				if (steeringActive) inFlightSteers.add(metadata.id);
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
		settle,
		deliver,
		dispose() {
			registered = false;
			currentContext = undefined;
			inFlightSteers.clear();
		},
	};
}
