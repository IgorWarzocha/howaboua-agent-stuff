import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	DiscordInboundTurn,
	DiscordNapIdle,
	DiscordNapWake,
} from "../contracts.ts";

// The journal is written before the gap counts as a nap, so it is ready when somebody wakes the agent.
export const HOUSEKEEPING_IDLE_MS = 105 * 60_000;
export const WAKE_IDLE_MS = 2 * 60 * 60_000;

type Activity = { id: string; at: number };
type Offer = {
	idle: DiscordNapIdle;
	attempted: boolean;
	firstActivity?: Activity;
};
type Rhythm = {
	idleSinceMs: number;
	offer?: Offer;
	claimed?: { requestId: string; wake: DiscordNapWake };
	napping?: boolean;
};
export type DiscordNapPlan =
	| { idle: DiscordNapIdle; readyAt?: never }
	| { idle?: never; readyAt?: number };

/** Persist clock evidence, not journal proof. Mutated only in an inbox transaction. */
export class DiscordNapRhythm {
	private readonly db: DatabaseSync;
	readonly isMain: (channelId: string) => boolean;

	constructor(db: DatabaseSync, isMain: (channelId: string) => boolean) {
		this.db = db;
		this.isMain = isMain;
	}

	hasQualifiedWake(processing: ReadonlySet<string>): boolean {
		const offer = this.read()?.offer;
		return Boolean(
			offer &&
			firstActivityAfterLongIdle(offer) &&
			!this.mainChannelBusy(processing),
		);
	}

	observe(turn: DiscordInboundTurn, now: number): void {
		if (turn.actor === "sibling" || !this.isMain(turn.channelId)) return;
		const at = Math.min(Date.parse(turn.receivedAt), now);
		if (!Number.isFinite(at)) return;
		const rhythm = this.read() ?? { idleSinceMs: at };
		const offer = rhythm.offer;
		// Catch-up visits rooms separately; the earliest real event, not the first
		// observed by the gateway, decides whether this particular gap was long enough.
		if (
			offer &&
			at >= offer.idle.idleSinceMs &&
			(!offer.firstActivity || at < offer.firstActivity.at)
		) {
			offer.firstActivity = { id: turn.id, at };
		}
		if (rhythm.napping && (!offer || at >= offer.idle.idleSinceMs)) {
			delete rhythm.napping;
		}
		rhythm.idleSinceMs = Math.max(rhythm.idleSinceMs, at);
		this.write(rhythm);
	}

	plan(now: number, processing: ReadonlySet<string>): DiscordNapPlan {
		if (this.mainChannelBusy(processing)) return {};
		const saved = this.read();
		const rhythm = saved ?? { idleSinceMs: now };
		if (!saved) this.write(rhythm);
		const offer = rhythm.offer;
		if (offer && !offer.firstActivity && offer.attempted) return {};
		// A passive post may end a long quiet gap without itself requesting a turn.
		// Keep this exact offer for the next real wake rather than replacing its proof.
		if (offer && firstActivityAfterLongIdle(offer)) return {};
		const readyAt = rhythm.idleSinceMs + HOUSEKEEPING_IDLE_MS;
		if (readyAt > now) return { readyAt };
		// A shorter delay may have left an unattempted offer on disk. Keep its replay key.
		const pending = offer && !offer.firstActivity ? offer.idle : undefined;
		if (pending && pending.observedAtMs >= readyAt) return { idle: pending };
		const idle = {
			spellId: pending?.spellId ?? randomUUID(),
			idleSinceMs: rhythm.idleSinceMs,
			observedAtMs: now,
		};
		rhythm.offer = { idle, attempted: false };
		this.write(rhythm);
		return { idle };
	}

	isNapping(): boolean {
		const rhythm = this.read();
		return Boolean(
			rhythm?.napping && rhythm.offer && !rhythm.offer.firstActivity,
		);
	}

	finishOffer(spellId: string, entered = false): void {
		const rhythm = this.read();
		if (rhythm?.offer?.idle.spellId !== spellId) return;
		rhythm.offer.attempted = true;
		if (entered && !rhythm.offer.firstActivity) rhythm.napping = true;
		else delete rhythm.napping;
		this.write(rhythm);
	}

	wake(): boolean {
		const rhythm = this.read();
		if (!rhythm?.napping) return false;
		delete rhythm.napping;
		this.write(rhythm);
		return true;
	}

	claim(
		requestId: string,
		channelId: string,
		wakingMessageIds: readonly string[],
		processing: ReadonlySet<string>,
		ready: (id: string) => boolean,
	): DiscordNapWake | undefined {
		if (!this.isMain(channelId)) return;
		const rhythm = this.read();
		if (!rhythm?.offer) return;
		const offer = rhythm.offer;
		const first = firstActivityAfterLongIdle(offer);
		// An unfinished catch-up or create on any root surface may still disclose an
		// earlier interruption. Do not roll over on incomplete evidence or delay chat.
		const wake =
			first && !this.mainChannelBusy(processing)
				? {
						...offer.idle,
						wokeAtMs: first.at,
						// First activity proves the quiet gap even if its channel has a separate
						// queued wake. Only promise IDs that this wake can actually present.
						wakingMessageIds: [
							...new Set([first.id, ...wakingMessageIds]),
						].filter(ready),
					}
				: undefined;
		delete rhythm.offer;
		delete rhythm.napping;
		if (wake) rhythm.claimed = { requestId, wake };
		this.write(rhythm);
		return wake;
	}

	rejoin(requestId: string): DiscordNapWake | undefined {
		const claimed = this.read()?.claimed;
		return claimed?.requestId === requestId ? claimed.wake : undefined;
	}

	settle(channelId: string, now: number): void {
		if (this.isMain(channelId)) this.write({ idleSinceMs: now });
	}

	reset(now: number): void {
		const claimed = this.read()?.claimed;
		// A pause/resume cannot rewrite the evidence of a still-active request.
		this.write({ idleSinceMs: now, ...(claimed ? { claimed } : {}) });
	}

	private mainChannelBusy(processing: ReadonlySet<string>): boolean {
		for (const id of processing) if (this.isMain(id)) return true;
		return false;
	}

	private read(): Rhythm | undefined {
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'nap_rhythm_v1'",
			)
			.get()?.["value"];
		// The transport writes this internal record only inside its own transactions.
		return typeof value === "string"
			? (JSON.parse(value) as Rhythm)
			: undefined;
	}

	private write(rhythm: Rhythm): void {
		this.db
			.prepare(`INSERT INTO disca_discord_settings VALUES ('nap_rhythm_v1', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
			.run(JSON.stringify(rhythm));
	}
}

function firstActivityAfterLongIdle(offer: Offer): Activity | undefined {
	const first = offer.firstActivity;
	return first &&
		first.at >= offer.idle.observedAtMs &&
		first.at - offer.idle.idleSinceMs >= WAKE_IDLE_MS
		? first
		: undefined;
}
