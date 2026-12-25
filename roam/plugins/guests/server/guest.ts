// A guest's settings entry: its name and picture, the person it is in Roam, its key and how it is reached.
import { invalid, type JsonValue } from "@earendil-works/pi-roam/v1";
import {
	hashToken,
	newToken,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { GuestKind, MAY } from "../contract.ts";
import type { RoamContext, RoamFacetHost } from "../plugin.ts";
import { wakeOf } from "../shared/agent-bridge/roam/settings.ts";
import { admit, dismiss, enroll } from "./access.ts";
import { Reachability } from "./reachability.ts";
import { Service } from "./service.ts";
import type { Guest } from "./state.ts";
import { GuestStore } from "./store.ts";

export function serveGuests(host: RoamFacetHost) {
	thingServer(host, GuestKind, {
		making: async ({ thing, workspace, input }, ctx) => {
			const { handle, through = "bridge" } = input;
			const enrolled = await enroll(thing, handle, workspace, ctx);
			await admit(enrolled, ctx);
			await (
				await ctx.get(GuestStore, {})
			).setGuest(
				{
					guest: thing,
					...enrolled,
					name: handle,
					about: "",
					face: "",
					may: MAY,
					reach: { through, url: "", several: false },
					routineKey: "",
					hash: "",
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(GuestStore, {})).forgetGuest({ guest: thing }, ctx);
			await dismiss(thing, ctx);
		},
		implement: ({ self, thing }) => {
			const store = self.get(GuestStore, {});
			const secrets = self.get(Secrets, {});
			const service = self.get(Service, {});
			const reachability = self.get(Reachability, {});
			const show = <T extends JsonValue>(pick: (guest: Guest) => T, none: T) =>
				self.derive([store.known], ([{ guests }]) => {
					const found = guests.find(({ guest }) => guest === thing);
					return found ? pick(found) : none;
				});
			const change = async (next: Partial<Guest>, ctx: RoamContext) => {
				const now = store.known.value.guests.find(
					({ guest }) => guest === thing,
				);
				if (!now) throw invalid("args", "This guest is gone");
				await store.setGuest({ ...now, ...next }, ctx);
				return now;
			};
			return {
				handle: () => show(({ name }) => name, ""),
				about: () => show(({ about }) => about, ""),
				face: () => show(({ face }) => face, ""),
				may: () => show(({ may }) => may, MAY),
				reach: () =>
					show(({ reach }) => reach, {
						through: "bridge" as const,
						url: "",
						several: false,
					}),
				routineKey: () => show(({ routineKey }) => !!routineKey, false),
				keyed: () => show(({ hash }) => !!hash, false),
				connected: () =>
					self.derive([reachability.listening], ([ids]) => ids.includes(thing)),
				address: () => service.address,
				problem: () => service.problem,
				port: () => self.derive([store.known], ([{ port }]) => port),
				introduce: async ({ handle, ...rest }, ctx) => {
					const { name, place } = await change(
						{ ...rest, ...(handle === undefined ? {} : { name: handle }) },
						ctx,
					);
					if (handle !== undefined && handle !== name)
						await change(await enroll(thing, handle, place, ctx), ctx);
					return null;
				},
				setMay: async (may, ctx) => {
					await change({ may }, ctx);
					return null;
				},
				setReach: async ({ reach, routineKey }, ctx) => {
					const token = routineKey.trim();
					const url = reach.url.trim();
					if (reach.through === "grokbot" && (url || token))
						try {
							wakeOf({
								wake: "grokbot-webhook",
								url,
								token: token || "kept",
							});
						} catch (error) {
							throw invalid(
								"args",
								error instanceof Error ? error.message : "Check the address",
							);
						}
					const kept = token
						? await secrets.put(
								{ thing, value: new TextEncoder().encode(token) },
								ctx,
							)
						: undefined;
					const before = await change(
						{
							reach: { ...reach, url },
							...(kept === undefined ? {} : { routineKey: kept }),
						},
						ctx,
					);
					if (kept !== undefined && before.routineKey)
						await secrets.remove(
							{ thing, token: before.routineKey as never },
							ctx,
						);
					return null;
				},
				setPort: async ({ port }, ctx) => {
					await store.setPort({ port }, ctx);
					await service.again({}, ctx);
					return null;
				},
				newKey: async (_args, ctx) => {
					const key = `roam_guest_${newToken()}`;
					await change({ hash: hashToken(key) }, ctx);
					await reachability.forget({ guest: thing }, ctx);
					return { key };
				},
			};
		},
	});
}
