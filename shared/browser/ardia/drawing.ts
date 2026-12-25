import { asRecord } from "../cdp/types.ts";
import type { ArdiaSource } from "./source.ts";

/**
 * TODO: turn on once Ardia draws tabs that aren't on screen. On Linux it stops
 * after one picture, so a live view would freeze. Everything behind this is
 * wired. Waiting for https://github.com/ardia-browser/ardia/pull/12062 or
 * https://github.com/ardia-browser/ardia/pull/13745.
 */
export const ARDIA_LIVE_VIEW: boolean = false;

/** Off screen a page gets one frame a second, or none. */
const DRAWN = `new Promise((done) => {
	setTimeout(() => done(false), 1500);
	let last = -Infinity;
	const frame = () => {
		const now = performance.now();
		if (now - last < 200) return done(true);
		last = now;
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
})`;

/** A picture of a page nobody draws hangs, and every later click with it. */
export async function requireDrawn(source: ArdiaSource, signal: AbortSignal) {
	const answer = await source.send(
		"Runtime.evaluate",
		{ expression: DRAWN, awaitPromise: true, returnByValue: true },
		undefined,
		AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
	);
	if (asRecord(answer["result"])["value"] !== true)
		throw new Error(
			"Ardia only draws tabs that are on screen. Read the page with open, or ask the user to bring up its window",
		);
}
