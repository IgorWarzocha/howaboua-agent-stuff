import type { ConnectionStatus } from "./contract.ts";
import type { DiscordLife } from "./discord-host.ts";

const NOTE_MS = 15 * 60_000;

/** What the settings page and the agent hear about the connection, and what last went wrong. */
export function createLiveStatus(life: () => DiscordLife | undefined) {
	const watchers = new Set<() => void>();
	let problem: string | null = null;
	let problemAt = 0;
	let wasOnline = false;

	function publish() {
		const now = life()?.status();
		const online = now?.connection === "online";
		// Back again: whatever broke the connection is over.
		if (online && !wasOnline && !now.held) problem = null;
		wasOnline = online;
		for (const watcher of watchers) watcher();
	}
	return {
		publish,
		note(message: string | null) {
			problem = message;
			problemAt = Date.now();
			publish();
		},
		watch(watcher: () => void) {
			watchers.add(watcher);
			return () => {
				watchers.delete(watcher);
			};
		},
		current(): ConnectionStatus | null {
			const now = life()?.status();
			if (now) {
				// Something that went wrong once and sorted itself out shouldn't look like a fault for good.
				const matters =
					now.held !== null ||
					now.connection !== "online" ||
					Date.now() - problemAt < NOTE_MS;
				return { ...now, error: matters ? problem : null };
			}
			return problem === null
				? null
				: {
						connection: "stopped",
						paused: true,
						queued: 0,
						missed: { total: 0, directed: 0, unavailable: 0 },
						active: false,
						napping: false,
						held: null,
						heldRequest: null,
						uncertain: [],
						error: problem,
					};
		},
	};
}
export type LiveStatus = ReturnType<typeof createLiveStatus>;
