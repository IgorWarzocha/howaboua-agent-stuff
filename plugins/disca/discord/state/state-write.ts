import { setTimeout as delay } from "node:timers/promises";

/** Retry only synchronous, local SQL work. The other writer may need this event loop to release its lock. */
export async function retryDiscordWrite<T>(write: () => T): Promise<T> {
	const deadline = performance.now() + 2_000;
	for (;;) {
		try {
			return write();
		} catch (error) {
			// Extended SQLite errors retain the primary code in the low byte. LOCKED,
			// constraint and I/O errors are not contention with another connection.
			if (
				!(
					error instanceof Error &&
					"errcode" in error &&
					typeof error.errcode === "number" &&
					(error.errcode & 0xff) === 5
				) ||
				performance.now() >= deadline
			)
				throw error;
			await delay(5);
		}
	}
}
