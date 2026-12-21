import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	withChordHost,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	againAll,
	againWhen,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { browserTools } from "./tools.ts";
import { BrowserSettingsKind } from "./contract.ts";
import { browserPlugin } from "./plugin.ts";
import { Routing } from "./routing.ts";
import { servePane } from "./pane-worker.ts";

export default defineFacet((host) => {
	const routing = new Routing();
	servePane(host, routing);
	contribute(host, browserPlugin.id("worker"), (object) => {
		const entries = object.registry(MachineEnvs);
		const runtime = object.registry(WorkerRuntime);
		object.onLive(async (ctx) => {
			try {
				await untilAborted(ctx);
			} finally {
				routing.reset();
			}
		});
		thingHarness(object, Machine, (machines) => {
			routing.machines(
				machines,
				(machine) => entries.value.get(machine.kind),
				withChordHost(runtime.value.host, BACKGROUND_CONTEXT),
			);
			return {
				again: againAll(
					againWhen([entries], (v) => v),
					...machines.map((machine) =>
						againWhen([machine.ref.state], (state) => state.kind),
					),
				),
			};
		});
		thingHarness(object, BrowserSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) {
				routing.configure();
				return {};
			}
			const again = againAll(
				againWhen([use.enabled], (v) => v),
				againWhen([use.cdpUrl], (v) => v),
				againWhen([use.launchCommand], (v) => v),
				againWhen([use.profileDirectory], (v) => v),
				againWhen([use.headless], (v) => v),
				againWhen([use.timeoutMs], (v) => v),
				againWhen([use.screencastFps], (v) => v),
			);
			if (!use.enabled.value) {
				routing.configure();
				return { again };
			}
			routing.configure({
				url: use.cdpUrl.value,
				timeoutMs: use.timeoutMs.value,
				fps: use.screencastFps.value,
				launch: {
					command: use.launchCommand.value,
					profileDirectory: use.profileDirectory.value,
					headless: use.headless.value,
				},
			});
			return {
				description:
					"Control Chromium on a permitted machine. Ask before unfamiliar low-trust navigation or consequential actions unless authorised. Never close a shared browser.",
				tools: browserTools(
					(api, id) => routing.tabs(id, String(api.conversationId)),
					() => routing.list(),
				),
				again,
			};
		});
	});
});
