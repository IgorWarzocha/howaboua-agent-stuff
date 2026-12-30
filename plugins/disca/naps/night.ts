import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Conversation, Harness } from "@earendil-works/pi-roam/v1/worker";
import type { AgentSettings, DiscaPages } from "../contract.ts";
import type { Naps } from "../discord-host.ts";
import type { LiveStatus } from "../live-status.ts";
import { dream } from "./dreams.ts";
import type { createNaps } from "./nap.ts";

const run = promisify(execFile);

/** What happens around a nap: the journal first, then the person's own command and one dream. */
export function createNight(
	naps: ReturnType<typeof createNaps>,
	status: Pick<LiveStatus, "note" | "publish">,
) {
	const dreaming = new Set<Promise<void>>();

	return (
		harness: Harness,
		conversation: Conversation,
		workingFolder: () => Promise<string | undefined>,
		settings: AgentSettings,
		pages: () => DiscaPages,
		live: Context,
	): Naps => ({
		wake: (wake) => naps.wake(conversation.id, wake),
		async start(idle, signal) {
			const context = withAbortSignal(signal, live);
			const nap = await naps.start(conversation, idle, context);
			if (nap.status !== "accepted") return false;
			if (!nap.armed) {
				status.note("The nap ended without a saved journal.");
				return false;
			}
			const folder = await workingFolder().catch(() => undefined);
			if (settings.afterNap && !folder)
				status.note(
					"The after-nap command needs a working folder on This device.",
				);
			if (settings.afterNap && folder)
				void run("sh", ["-c", settings.afterNap], {
					cwd: folder,
					timeout: 60_000,
				}).catch(() => status.note("The command after a nap failed."));
			if (settings.dreams && !dreaming.size) {
				const home = {
					files: folder ? settings.files : undefined,
					wakeWordsFile: settings.discord.wakeWordsFile,
					pages: pages(),
				};
				const night = dream(
					harness,
					conversation,
					idle.spellId,
					home,
					settings.side,
					live,
				)
					.then((ended) => {
						if (ended.status !== "done")
							status.note("The last dream did not finish.");
					})
					.catch(() => {
						if (!live.abortSignal?.aborted)
							status.note("The last dream failed.");
					})
					.finally(() => {
						dreaming.delete(night);
						status.publish();
					});
				dreaming.add(night);
			}
			return true;
		},
	});
}
