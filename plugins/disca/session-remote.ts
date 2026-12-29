import { forbidden, untilAborted } from "@earendil-works/pi-roam/v1";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { type ConnectionStatus, DiscaSession } from "./contract.ts";
import type { DiscordLife } from "./discord-host.ts";
import type { LiveStatus } from "./live-status.ts";

type Host = Parameters<
	Parameters<typeof import("@earendil-works/pi-roam/v1").defineFacet>[0]
>[0];

/** The operator's side of the live agent: what it is doing, and the controls on the settings page. */
export function serveSession(
	host: Host,
	life: () => DiscordLife | undefined,
	status: LiveStatus,
) {
	host.serve(
		DiscaSession,
		(_params, _principal, _admitted, object) => {
			const shown = object.writable<ConnectionStatus | null>(status.current());
			const live = object.derive([shown], ([value]) => value);
			object.onLive(async (context) => {
				const update = () => {
					const now = status.current();
					if (JSON.stringify(shown.value) !== JSON.stringify(now))
						shown.set(now);
				};
				const unwatch = status.watch(update);
				update();
				try {
					await untilAborted(context);
				} finally {
					unwatch();
				}
			});
			return {
				status: () => live,
				control: async (input) => {
					const resident = life()?.resident;
					if (!resident) throw forbidden("The agent is not on Discord");
					if (input.action === "pause") await resident.pause();
					else if (input.action === "resume") await resident.resume();
					else if (input.action === "reconnect") await resident.reconnect();
					else if (input.action === "acknowledge") {
						if (await resident.acknowledgeUncertainDelivery(input.key))
							await resident.resume();
					} else {
						const request = life()?.status().heldRequest;
						if (request) await resident.discardHeldTurn(request);
					}
					// Dealt with. The old warning would only look like a new one.
					status.note(null);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(DiscaSession) },
	);
}
