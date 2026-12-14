import type { Message } from "discord.js";
import type { Wake } from "./routing.ts";

type Dispatch = (wake: Wake, messages: Message[]) => void;

interface PendingBatch {
	wake: Wake;
	timer: NodeJS.Timeout;
	messages: Message[];
}

export class FollowupBatches {
	readonly #dispatch: Dispatch;
	readonly #pending = new Map<string, PendingBatch>();

	constructor(dispatch: Dispatch) {
		this.#dispatch = dispatch;
	}

	add(wake: Wake, message: Message): void {
		const key = JSON.stringify([
			message.channelId,
			wake.rootId,
			wake.owner.linkId,
		]);
		const batch = this.#pending.get(key);
		if (batch) {
			batch.messages.push(message);
			return;
		}
		const timer = setTimeout(() => this.#flush(key), 15_000);
		this.#pending.set(key, { wake, timer, messages: [message] });
	}

	#flush(key: string): void {
		const batch = this.#pending.get(key);
		if (!batch) return;
		this.#pending.delete(key);
		clearTimeout(batch.timer);
		batch.messages.sort(
			(a, b) =>
				a.createdTimestamp - b.createdTimestamp ||
				Number(BigInt(a.id) - BigInt(b.id)),
		);
		this.#dispatch(batch.wake, batch.messages);
	}

	// Start deliveries synchronously so shutdown can await them with the other in-flight work.
	close(): void {
		for (const key of this.#pending.keys()) this.#flush(key);
	}
}
