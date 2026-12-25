// Whether something is waiting to pass on a guest's calls, and the wait itself.
import {
	arr,
	bool,
	method,
	nul,
	obj,
	str,
	ThingId,
	until,
	untilAborted,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { guestsPlugin, type RoamFacetHost } from "../plugin.ts";
import { GuestStore } from "./store.ts";

/** Below what proxies and clients cut off by themselves. */
const HOLD_MS = 25_000;
/** Between two waits. */
const GRACE_MS = 10_000;

export const Reachability = guestsPlugin.local("reachability", {
	version: 1,
	params: {},
	members: {
		listening: arr(ThingId),
		/** The calls nobody took yet. Empty after a while without any. */
		wait: method(obj({ guest: ThingId, ready: bool() }), arr(str())),
		/** Its key changed: whoever still waits with the old one is gone. */
		forget: method(obj({ guest: ThingId }), nul()),
	},
});

export function serveReachability(host: RoamFacetHost) {
	host.serve(Reachability, (_params, self) => {
		const store = self.get(GuestStore, {});
		const listening = self.writable<ThingId[]>([]);
		const waits = new Map<ThingId, number>();
		const timers = new Map<ThingId, ReturnType<typeof setTimeout>>();
		let ended = false;
		const gone = (guest: ThingId) => {
			clearTimeout(timers.get(guest));
			timers.delete(guest);
			listening.set(listening.value.filter((item) => item !== guest));
		};
		const open = (guest: ThingId) =>
			store.known.value.calls.flatMap((call) =>
				call.guest === guest && !call.rung ? [call.id] : [],
			);
		self.onLive(async (ctx) => {
			ended = false;
			try {
				await untilAborted(ctx);
			} finally {
				ended = true;
				for (const timer of timers.values()) clearTimeout(timer);
				timers.clear();
			}
		});
		return {
			listening: self.derive([listening], ([ids]) => ids),
			wait: async ({ guest, ready }, ctx) => {
				clearTimeout(timers.get(guest));
				waits.set(guest, (waits.get(guest) ?? 0) + 1);
				if (ready !== listening.value.includes(guest))
					listening.set(
						ready
							? [...listening.value, guest]
							: listening.value.filter((item) => item !== guest),
					);
				const limit = AbortSignal.timeout(HOLD_MS);
				try {
					await until(
						store.known,
						() => open(guest).length > 0,
						withAbortSignal(
							ctx.abortSignal
								? AbortSignal.any([ctx.abortSignal, limit])
								: limit,
							ctx,
						),
					);
				} catch (error) {
					if (!limit.aborted) throw error;
				} finally {
					const left = (waits.get(guest) ?? 1) - 1;
					waits.set(guest, left);
					// A timer that outlives this object would throw where nobody catches it, and stop Roam.
					if (!left && !ended) {
						const timer = setTimeout(() => gone(guest), GRACE_MS);
						timer.unref();
						timers.set(guest, timer);
					}
				}
				return open(guest);
			},
			forget: async ({ guest }) => {
				gone(guest);
				return null;
			},
		};
	});
}
