/** In-process sliding window. Never charge a denied request or extend its cooldown. */
export class RateLimiter {
	readonly #limit: number;
	readonly #windowMs: number;
	readonly #hits = new Map<string, number[]>();
	#sweepAt = 0;

	constructor(limit: number, windowMs: number) {
		if (limit < 1 || windowMs <= 0) throw new RangeError("Invalid rate limit");
		this.#limit = limit;
		this.#windowMs = windowMs;
	}

	allow(id: string): boolean {
		const now = Date.now();
		const cutoff = now - this.#windowMs;
		if (now >= this.#sweepAt) {
			for (const [key, times] of this.#hits)
				if (times[times.length - 1] <= cutoff) this.#hits.delete(key);
			this.#sweepAt = now + this.#windowMs;
		}
		const hits = this.#hits.get(id)?.filter((t) => t > cutoff) ?? [];
		if (hits.length >= this.#limit) return false;
		hits.push(now);
		this.#hits.set(id, hits);
		return true;
	}

	denialMessage() {
		const minutes = Math.max(1, Math.round(this.#windowMs / 60_000));
		return `Rate limit: ${this.#limit} deliveries per ${minutes} min for this Discord user.`;
	}
}
