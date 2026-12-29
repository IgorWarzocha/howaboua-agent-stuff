// Agent Bridge's service, run by Roam itself for guests that aren't reached through an Agent Bridge.
import { join } from "node:path";
import {
	method,
	nul,
	obj,
	reportError,
	str,
	type ThingId,
	untilAborted,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { matchesHash, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	guestsPlugin,
	type RoamContext,
	type RoamFacetHost,
} from "../plugin.ts";
import type { FeedBridgeService } from "../feed.ts";
import { openDoor } from "../shared/agent-bridge/roam/door.ts";
import {
	CALLBACK_HOST,
	type Guest as Served,
	wakeOf,
} from "../shared/agent-bridge/roam/settings.ts";
import { Reachability } from "./reachability.ts";
import { seats } from "./seat.ts";
import type { Guest, State } from "./state.ts";
import { GuestStore } from "./store.ts";

export const Service = guestsPlugin.local("service", {
	version: 1,
	params: {},
	members: {
		address: str(),
		problem: str(),
		/** Tries again, such as after another program freed the port. */
		again: method(obj({}), nul()),
	},
});

/** Which guests run here, as far as the service depends on it. */
const wanted = ({ guests, port }: State) => ({
	port,
	guests: guests.filter(
		({ reach, hash, routineKey }) =>
			hash &&
			(reach.through === "events" ||
				(reach.through === "grokbot" && reach.url && routineKey)),
	),
});
/** Safe in a config: a guest's own id has other characters. */
const idOf = ({ name }: Guest) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^[-_]+/, "") || "guest";

export function serveService(
	host: RoamFacetHost,
	feedBridge: () => FeedBridgeService | undefined = () => undefined,
) {
	host.serve(Service, (_params, self) => {
		const store = self.get(GuestStore, {});
		const secrets = self.get(Secrets, {});
		const runtime = self.registry(ServerRuntime);
		const seat = seats(
			store,
			self.get(Reachability, {}),
			() => runtime.value,
			feedBridge,
		);
		const address = self.writable("");
		const problem = self.writable("");
		let live: RoamContext | undefined;
		let current = "";
		let close: (() => Promise<void>) | undefined;
		let work = Promise.resolve();

		async function open(state: State, ctx: RoamContext) {
			const { port, guests } = wanted(state);
			const ids = new Map<ThingId, string>();
			for (const guest of guests) {
				let id = idOf(guest);
				for (let n = 2; [...ids.values()].includes(id); n++)
					id = `${idOf(guest)}-${n}`;
				ids.set(guest.guest, id);
			}
			const served = await Promise.all(
				guests.map(async ({ guest, reach, routineKey }): Promise<Served> => {
					const token =
						reach.through === "grokbot"
							? await withSecret(
									secrets,
									{ thing: guest, token: routineKey as never },
									(bytes) => new TextDecoder().decode(bytes),
									ctx,
								)
							: "";
					return {
						id: ids.get(guest)!,
						store: guest,
						wake: wakeOf(
							token
								? { wake: "grokbot-webhook", url: reach.url, token }
								: { wake: "events" },
						),
						seat: {
							ask: async (tool, args) => {
								const now = seat.find(guest);
								if (!now) throw new Error("That guest is gone");
								return seat.ask(now, tool, args, ctx);
							},
							wait: async (ready, signal) => [
								...(await seat.wait(
									guest,
									ready,
									withAbortSignal(signal, ctx),
								)),
							],
							rung: async (call, reached) => {
								await seat.rung(guest, call, reached, ctx);
							},
						},
					};
				}),
			);
			const connections = guests.map((guest) => ({
				accepts: (key: string) => matchesHash(key, guest.hash),
				guests: [
					guest,
					...(guest.reach.through === "grokbot" && guest.reach.several
						? guests.filter(
								(other) =>
									other.guest !== guest.guest &&
									other.place === guest.place &&
									other.reach.through === "grokbot",
							)
						: []),
				].map((item) => ids.get(item.guest)!),
			}));
			return openDoor(
				{
					port,
					dir: join(runtime.value.dataDir, "guests"),
					callbackHost: CALLBACK_HOST,
					guests: served,
					connections,
				},
				(line) => console.error(`guests: ${line}`),
			);
		}
		async function settle(force = false) {
			const state = store.known.value;
			const now = wanted(state);
			const key =
				live && now.guests.length
					? JSON.stringify([
							now.port,
							now.guests.map(
								({ guest, name, place, reach, hash, routineKey }) => [
									guest,
									name,
									place,
									reach,
									hash,
									routineKey,
								],
							),
						])
					: "";
			if (key === current && !force) return;
			current = key;
			await close?.();
			close = undefined;
			// Ended: there is nobody left to tell.
			if (!live) return;
			address.set("");
			problem.set("");
			if (!key) return;
			try {
				close = await open(state, live);
				address.set(`http://127.0.0.1:${now.port}/mcp`);
			} catch (error) {
				reportError("guests: the service did not start", error, live);
				problem.set(error instanceof Error ? error.message : "Didn't start");
			}
		}
		const queue = (force?: boolean) => {
			work = work
				.then(() => settle(force))
				.catch((error: unknown) => {
					if (live) reportError("guests: the service", error, live);
				});
			return work;
		};
		self.on(store.known, () => void queue());
		self.onLive(async (ctx) => {
			live = ctx;
			void queue();
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
				await queue();
			}
		});
		return {
			address: self.derive([address], ([text]) => text),
			problem: self.derive([problem], ([text]) => text),
			again: async () => {
				await queue(true);
				return null;
			},
		};
	});
}
