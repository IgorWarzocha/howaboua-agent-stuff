import {
	type Context,
	forbidden,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	admitBySessionAccess,
} from "@earendil-works/pi-roam/v1/worker";
import { type ConnectionStatus, DiscaSession } from "./contract.ts";
import type { DiscordLife } from "./discord-host.ts";
import { discaPlugin } from "./plugin.ts";
import { submitHome } from "./shared/roam-home/worker.ts";
import type { LiveStatus } from "./live-status.ts";

type Host = Parameters<
	Parameters<typeof import("@earendil-works/pi-roam/v1").defineFacet>[0]
>[0];

/** The operator's side of the live agent: what it is doing, and the controls on the settings page. */
export function serveSession(
	host: Host,
	life: () => DiscordLife | undefined,
	status: LiveStatus,
	home: (context: Context) => Promise<Conversation | undefined>,
) {
	host.serve(
		DiscaSession,
		(_params, principal, _admitted, object) => {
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
				feedWake: async ({ text, requestId }, context) => {
					if (principal.kind !== "server")
						throw forbidden("Only the server can deliver Feed wakes");
					const conversation = await home(context);
					if (!conversation)
						throw new Error("The home conversation is not ready");
					await submitHome(
						conversation,
						{
							...inputDraft(
								{ kind: "plugin", plugin: discaPlugin.name, name: "Feed" },
								text,
								[],
							),
							requestId,
						},
						context,
					);
					return null;
				},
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
