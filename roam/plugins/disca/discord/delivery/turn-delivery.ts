import { setTimeout as delay } from "node:timers/promises";
import type { DiscordResidentOptions } from "../resident.ts";
import type { DiscordSessionMessage } from "../contracts.ts";
import type { DiscordInbox } from "../inbox/inbox.ts";
import type { DiscordTurn } from "../inbox/turn-store.ts";
import type { DiscordOutput } from "./output-delivery.ts";
import { parseDiscordOutput } from "./output.ts";
import type { DiscordProgress } from "./progress.ts";
import {
	DELIVERY_IDLE_MS,
	DELIVERY_MAX_WAIT_MS,
	deliveryWaitOver,
} from "./quiet-wait.ts";
import type { DiscordReceipts } from "./receipts.ts";
import { retryDiscordWrite } from "../state/state-write.ts";

type Options = Pick<DiscordResidentOptions, "onTurn"> & {
	onMessage: DiscordResidentOptions["onMessage"] | undefined;
	inbox: DiscordInbox;
	output: DiscordOutput;
	receipts: DiscordReceipts;
	progress: DiscordProgress;
	signal: AbortSignal;
	connected(): boolean;
};

/** Own the persisted transcript and delivery boundaries of one claimed turn. */
export function createTurnDelivery({
	onMessage,
	onTurn,
	inbox,
	output,
	receipts,
	progress,
	signal,
	connected,
}: Options) {
	async function append(message: DiscordSessionMessage) {
		if (!onMessage)
			throw new Error("Discord session input callback is unavailable.");
		signal.throwIfAborted();
		await retryDiscordWrite(() => inbox.messages.dispatch(message.id));
		await onMessage(message, signal);
		signal.throwIfAborted();
		await retryDiscordWrite(() => inbox.messages.acknowledge(message.id));
	}

	async function appendMessagesBeforeWake(turn: DiscordTurn) {
		if (!turn.sessionWake) return;
		const boundary = inbox.messages.boundary(turn.requestId);
		if (boundary === undefined)
			throw new Error("Missing Discord session wake boundary.");
		const scope = { channelId: turn.channelId, boundary };
		let message: DiscordSessionMessage | undefined;
		while ((message = inbox.messages.next(scope))) await append(message);
	}

	async function deliverPendingIntermediate(
		requestId: string,
		deliverySignal: AbortSignal,
	) {
		for (const group of inbox.turns.pendingIntermediate(requestId)) {
			deliverySignal.throwIfAborted();
			if (!connected())
				throw new Error("Discord disconnected before intermediate delivery.");
			await output.flush(
				requestId,
				group.entryKey,
				group.blocks,
				deliverySignal,
			);
			await retryDiscordWrite(() =>
				inbox.turns.clearIntermediate(requestId, group.entryKey),
			);
		}
	}

	async function waitForLegacyDelivery(
		channelId: string,
		waitStartedAt: number,
	) {
		while (true) {
			const lastInboundAt = inbox.lastInbound(channelId);
			const now = Date.now();
			if (
				lastInboundAt === undefined ||
				deliveryWaitOver({ lastInboundAt, waitStartedAt }, now)
			)
				return;
			const next = Math.min(
				lastInboundAt + DELIVERY_IDLE_MS,
				waitStartedAt + DELIVERY_MAX_WAIT_MS,
			);
			await delay(Math.max(1, next - now), undefined, { signal });
		}
	}

	return {
		append,
		// A settled non-answer is not a delivery failure. Never consume pending output.
		async miss(turn: DiscordTurn, reason: string | undefined) {
			return retryDiscordWrite(() => {
				signal.throwIfAborted();
				return inbox.miss(turn.requestId, reason, receipts);
			});
		},
		async intermediate(
			{
				requestId,
				entryId,
				text,
			}: { requestId: string; entryId: string | number; text: string },
			observer?: AbortSignal,
		) {
			const deliverySignal = observer
				? AbortSignal.any([signal, observer])
				: signal;
			const blocks = parseDiscordOutput(text);
			await retryDiscordWrite(() => {
				deliverySignal.throwIfAborted();
				inbox.turns.retainIntermediate(requestId, `entry:${entryId}`, blocks);
			});
			await deliverPendingIntermediate(requestId, deliverySignal);
		},
		async run(turn: DiscordTurn): Promise<"complete" | "waitingForConnection"> {
			let final = inbox.turns.final(turn.requestId);
			if (!final) {
				await appendMessagesBeforeWake(turn);
				signal.throwIfAborted();
				const stopProgress =
					turn.cause === "directed"
						? progress.showWhileWorking(turn, signal)
						: undefined;
				try {
					const answer = await onTurn(turn, signal);
					signal.throwIfAborted();
					const blocks = parseDiscordOutput(
						typeof answer === "string" ? answer : answer.text,
					);
					await retryDiscordWrite(() =>
						inbox.turns.saveFinal(
							turn.requestId,
							blocks,
							typeof answer === "string" ? "final" : `entry:${answer.entryId}`,
							Date.now(),
						),
					);
				} finally {
					await stopProgress?.();
				}
				final = inbox.turns.final(turn.requestId);
			}
			if (!final) throw new Error("Discord final output was not retained.");
			receipts.assertNoUnresolvedSend(turn.requestId);
			await deliverPendingIntermediate(turn.requestId, signal);
			if (final.blocks.length > 0) {
				// Native session wakes wait for quiet before inference, not before delivery.
				if (!turn.sessionWake)
					await waitForLegacyDelivery(turn.channelId, final.waitStartedAt);
				// The final is durable and its flush has not started. Reconnect pumps
				// the active claim through the same receipt checks, without inference.
				if (!connected()) return "waitingForConnection";
				await output.flush(
					turn.requestId,
					final.entryKey,
					final.blocks,
					signal,
				);
			}
			signal.throwIfAborted();
			await retryDiscordWrite(() => inbox.complete(turn.requestId));
			return "complete";
		},
	};
}
