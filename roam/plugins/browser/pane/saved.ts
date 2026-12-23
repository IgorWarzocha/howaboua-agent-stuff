import { BACKGROUND_CONTEXT, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineDoc,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Routing, SavedTabs } from "../machine/routing.ts";
import { browserPlugin } from "../plugin.ts";

/** The session's open tabs, so they come back after a restart. */
const Tabs = defineDoc<{ machines: SavedTabs }>({
	kind: browserPlugin.id("tabs"),
	version: 1,
	scope: "session",
	initial: () => ({ machines: {} }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
});

/** Saves tabs as they change. Call the result with each harness the session gets. */
export function keepTabs(routing: Routing) {
	let last = "";
	let ready: OpenHarness | undefined;
	let written = Promise.resolve();
	routing.changed = (machines) => {
		const next = JSON.stringify(machines);
		const open = ready;
		if (!open || open.closing || next === last) return;
		last = next;
		written = written
			.then(() =>
				open.durable.commit(async (tx) => {
					(await tx.doc(Tabs)).machines = machines;
				}, BACKGROUND_CONTEXT),
			)
			.catch((error) => {
				if (!open.closing) console.error("Browser tabs not saved", error);
			});
	};
	// The agent asked for this tab, so tell it, also when that starts a new turn.
	routing.returned = (conversation, { id, url }, by) => {
		const target = conversationKey(Number(conversation) as ConversationId);
		void ready
			?.submit(
				target,
				{
					author: {
						kind: "plugin",
						plugin: browserPlugin.name,
						name: "Browser",
					},
					text:
						by +
						" handed browser tab " +
						id +
						" back to you, now at " +
						url +
						". Take a fresh look at it and carry on.",
					requestId: uuidv7(),
					whenBusy: "steer",
				},
				BACKGROUND_CONTEXT,
			)
			.catch((error) => console.error("Browser handover not sent", error));
	};
	return async (next: OpenHarness | undefined) => {
		if (!next || next === ready) return;
		// A document can't leave its commit, so take a copy.
		last = await next.durable.commit(
			async (tx) => JSON.stringify((await tx.doc(Tabs)).machines),
			BACKGROUND_CONTEXT,
		);
		ready = next;
		routing.restore(JSON.parse(last) as SavedTabs);
	};
}
