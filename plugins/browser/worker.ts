import { BROWSER_SAFETY } from "./shared/tool-copy.ts";
import {
	agentTool,
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	type ConversationId,
	defineExtension,
	GenerationTask,
	hook,
	withChordHost,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	againAll,
	againWhen,
	HarnessPlugins,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { clearScreenshots, readScreenshot } from "./automation/results.ts";
import { browserTools } from "./automation/tools.ts";
import { BrowserSettingsKind } from "./contract.ts";
import { createBrowserGuardianClassifier } from "./guardian-policy.ts";
import { browserPlugin } from "./plugin.ts";
import { Routing } from "./machine/routing.ts";
import { keepTabs } from "./pane/saved.ts";
import { servePane } from "./pane/worker.ts";
import { GuardianActionClassifiers } from "./shared/roam-guardian-policy/policy.ts";
import { ImageSources } from "./shared/roam-media/images.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";

const BROWSER_TOOL = agentTool(BrowserSettingsKind.name, "browser");

export default defineFacet((host) => {
	const routing = new Routing();
	servePane(host, routing);
	contribute(host, browserPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[BROWSER_TOOL]: { alias: "browser", exposure: "deferred" },
		});
	});
	contribute(host, browserPlugin.id("image-source"), (part) => {
		part.contribute(ImageSources, async (ref) => readScreenshot(ref));
	});
	contribute(host, browserPlugin.id("guardian-policy"), (part) => {
		part.contribute(
			GuardianActionClassifiers,
			createBrowserGuardianClassifier((refId, targetHost) => {
				const machines = routing.list();
				const candidates = targetHost
					? machines.filter(
							(m) => m.machine === targetHost || m.name === targetHost,
						)
					: machines;
				for (const { machine } of candidates) {
					const info = routing.pane(machine).info(refId);
					if (info) return { url: info.url, profile: info.profile };
				}
				return undefined;
			}),
		);
	});
	let nameOf: (id: ConversationId) => string = () => "";
	contribute(host, browserPlugin.id("presence"), (part) => {
		const settings = part.registry(SessionSettings);
		nameOf = (id) =>
			(settings.value?.known &&
				settings.value.conversations.get(conversationKey(id))?.name) ||
			"";
		// An agent is in the browser until its run ends, not only while a call runs.
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: browserPlugin.id("presence"),
				hooks: [
					hook(GenerationTask, {
						onRunEnd(_end, api) {
							routing.leave(String(api.conversationId));
						},
					}),
				],
			}),
		]);
	});
	const opened = keepTabs(routing);
	contribute(host, browserPlugin.id("tab-keeper"), (part) => {
		part.on(part.registry(SessionHarness), ({ value }) => opened(value));
	});
	contribute(host, browserPlugin.id("worker"), (object) => {
		const entries = object.registry(MachineEnvs);
		const runtime = object.registry(WorkerRuntime);
		object.onLive(async (ctx) => {
			try {
				await untilAborted(ctx);
			} finally {
				routing.reset();
				clearScreenshots();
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
				againWhen([use.allowUser], (v) => v),
				againWhen([use.cdpUrl], (v) => v),
				againWhen([use.launchCommand], (v) => v),
				againWhen([use.profileDirectory], (v) => v),
			);
			if (!use.enabled.value) {
				routing.configure();
				return { again };
			}
			routing.configure({
				allowUser: use.allowUser.value,
				url: use.cdpUrl.value,
				command: use.launchCommand.value,
				profileDirectory: use.profileDirectory.value,
			});
			return {
				description:
					"Your own Chromium on a permitted machine. " + BROWSER_SAFETY,
				tools: browserTools(
					runtime.value.session,
					(api, id) =>
						routing.tabs(
							id,
							String(api.conversationId),
							nameOf(api.conversationId),
						),
					() => routing.list(),
					(host, signal) => routing.status(host, signal),
				),
				again,
			};
		});
	});
});
