// A guest's seat in Roam, as the service sees it. Agent Bridge reaches it over HTTP with the guest's key. The copy
// inside the Roam plugin hands in its own, without a network between them.
import { record } from "../relay/protocol.ts";

export type Reply = { text: string } | { error: string };
export interface Seat {
	/** Runs one of the guest's tools. */
	ask(tool: string, args: Record<string, unknown>): Promise<Reply>;
	/** Waits until something is new for the guest. Empty: nothing came up for a while. `ready`: a call would arrive. */
	wait(ready: boolean, signal: AbortSignal): Promise<string[]>;
	/** What became of a call. */
	rung(call: string, reached: boolean): Promise<void>;
}

const ASK_MS = 60_000;
/** Longer than Roam holds a wait. */
const WAIT_MS = 45_000;
const PATH = "/x/howaboua.guests/seat";

export function remoteSeat(base: string, key: string): Seat {
	const url = new URL(PATH, base);
	async function post(body: object, signal: AbortSignal) {
		const response = await fetch(url, {
			method: "POST",
			redirect: "error",
			signal,
			headers: {
				authorization: "Bearer " + key,
				"content-type": "application/json",
			},
			body: JSON.stringify(body),
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error("Roam answered HTTP " + response.status);
		}
		const data: unknown = await response.json();
		if (!record(data)) throw new Error("Invalid answer from Roam");
		return data;
	}
	return {
		async ask(tool, args) {
			const data = await post({ tool, args }, AbortSignal.timeout(ASK_MS));
			if (typeof data.text === "string") return { text: data.text };
			if (typeof data.error === "string") return { error: data.error };
			throw new Error("Invalid answer from Roam");
		},
		async wait(ready, signal) {
			const { calls } = await post(
				{ wait: true, ready },
				AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]),
			);
			return Array.isArray(calls)
				? calls.filter((call) => typeof call === "string")
				: [];
		},
		async rung(call, reached) {
			await post({ rung: call, reached }, AbortSignal.timeout(ASK_MS));
		},
	};
}
