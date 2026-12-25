// A guest belongs where its settings entry is. Moved to another project, its access goes along.
import {
	type Context,
	type contribute,
	type ThingId,
	ThingPlace,
	until,
	untilAborted,
	withAbortSignal,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { setTimeout as pause } from "node:timers/promises";
import type { RoamContext } from "../plugin.ts";
import { admit, isOpen } from "./access.ts";
import { GuestStore } from "./store.ts";

const FIRST_WAIT_MS = 2_000;
const LAST_WAIT_MS = 60_000;

export function followMoves(
	self: Parameters<Parameters<typeof contribute>[2]>[0],
) {
	const store = self.get(GuestStore, {});
	const runtime = self.registry(ServerRuntime);
	const held = new Map<ThingId, AbortController>();
	let live: Context | undefined;

	async function follow(guest: ThingId, root: RoamContext) {
		const { workspace } = await root.get(ThingPlace, { thing: guest });
		for (;;) {
			const now = () =>
				store.known.value.guests.find((item) => item.guest === guest);
			await until(
				workspace,
				(to) => {
					const place = now()?.place;
					return !!to && place !== undefined && to !== place;
				},
				root,
			);
			const before = now();
			const to = workspace.value;
			if (!before || !to) return;
			await admit({ ...before, place: to }, root);
			// Nobody can open an archived or deleted project, so there is nothing to take away.
			if (await isOpen(before.place, root)) {
				const left = await root.get(Workspace, { workspace: before.place });
				await left.unsetRole?.(
					{ party: { kind: "person", person: before.person } },
					root,
				);
			}
			// Last, so all of it is done again after an error.
			const after = now();
			if (after) await store.setGuest({ ...after, place: to }, root);
		}
	}
	/** A guest being made has no place yet, and one in an archived project has none for now. */
	async function watch(guest: ThingId, ctx: Context, signal: AbortSignal) {
		for (let wait = FIRST_WAIT_MS; !signal.aborted; wait = LAST_WAIT_MS) {
			await runtime.value.host
				.root((root) => follow(guest, root), ctx)
				.catch(() => {});
			await pause(wait, undefined, { signal }).catch(() => {});
		}
	}
	function settle() {
		const guests = live ? store.known.value.guests : [];
		for (const [guest, stop] of held)
			if (!guests.some((item) => item.guest === guest)) {
				held.delete(guest);
				stop.abort();
			}
		for (const { guest } of guests) {
			if (!live || held.has(guest)) continue;
			const stop = new AbortController();
			held.set(guest, stop);
			void watch(guest, withAbortSignal(stop.signal, live), stop.signal);
		}
	}
	self.on(store.known, settle);
	self.onLive(async (ctx) => {
		live = ctx;
		settle();
		try {
			await untilAborted(ctx);
		} finally {
			live = undefined;
			settle();
		}
	});
}
