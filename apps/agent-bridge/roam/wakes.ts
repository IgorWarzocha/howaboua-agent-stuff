// Wakes a guest where it lives when Roam has something new for it. Only that something is new leaves the house: the
// guest comes and reads the rest itself.
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { runInbox } from "../relay/inbox.ts";
import { type Data, field, Queue } from "../relay/protocol.ts";
import { EVENT } from "./mcp.ts";
import type { Guest, Settings } from "./settings.ts";

const NOTE =
	"Something new for you in Roam. Read it with roam_read. Answer there with roam_say if it needs you.";
const RETRY_MS = [1_000, 5_000, 15_000, 60_000];

const events = {
	event: EVENT,
	ingest: (data: Data) => ({
		id: field(data, "id"),
		stamp: new Date().toISOString(),
	}),
} as const;

export function wakes(
	{ dir, callbackHost }: Pick<Settings, "dir" | "callbackHost">,
	guest: Guest,
	report: (line: string) => void,
) {
	const { id, store = id, seat, wake } = guest;
	const queue = new Queue();
	const file = join(dir, `roam-${store}.sqlite`);
	const inbox = (path: string, data: Data) =>
		queue.run(() => runInbox(file, events, callbackHost, path, data));

	async function ring(call: string) {
		if (wake.type === "events") {
			const [status] = await inbox("/ingest", { id: call });
			return status === 200;
		}
		const { ok } = await wake.connector.deliver(
			{
				platform: "Roam",
				label: id,
				subject: "New in Roam",
				task: NOTE,
				timestamp: new Date().toISOString(),
				json: { event: events.event, id: call, guest: id },
				note: NOTE,
			},
			wake.options,
		);
		return ok;
	}

	/** Whether it can be woken. An event needs somebody who subscribed. */
	async function ready() {
		if (wake.type !== "events") return true;
		const [, { subscriptions }] = await inbox("/status", {});
		return !!subscriptions;
	}

	async function run(signal: AbortSignal) {
		let failures = 0;
		while (!signal.aborted) {
			try {
				for (const call of await seat.wait(await ready(), signal))
					await seat.rung(call, await ring(call));
				if (failures) report(`${id}: connected to Roam again`);
				failures = 0;
			} catch (error) {
				if (signal.aborted) return;
				if (!failures)
					report(
						`${id}: ${error instanceof Error ? error.message : "Roam is unreachable"}`,
					);
				const delay = RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)];
				await pause(delay, undefined, { signal }).catch(() => {});
			}
		}
	}
	return { file, inbox, run };
}
