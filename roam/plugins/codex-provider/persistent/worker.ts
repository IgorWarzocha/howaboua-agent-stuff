import {
	contribute,
	type defineFacet,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type Api,
	defineExtension,
	GenerationTask,
	hook,
	type Model,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	HarnessPlugins,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { OpenAIResponsesKind } from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";
import { PccPersistent } from "../shared/roam-persistent/contract.ts";
import { createPersistent } from "../shared/roam-persistent/worker.ts";
import { persistent } from "./contract.ts";
import { persistentEffort, requestIsPersistent } from "./effort.ts";

function supports(model: Model<Api> | undefined) {
	return (
		model?.id === "gpt-6.3-astra" &&
		model.api === "openai-codex-responses" &&
		!!model.compat &&
		"supportsMidConvoEffort" in model.compat &&
		model.compat.supportsMidConvoEffort === true
	);
}

export function installPersistent(
	...[host, self]: Parameters<Parameters<typeof defineFacet>[0]>
) {
	let codex = new Set<string>();
	let pcc = false;
	const mode = createPersistent(host, {
		contract: persistent,
		offers: (choice) =>
			!pcc && choice.model === "gpt-6.3-astra" && codex.has(choice.provider),
		runs: (agent, model) =>
			!!agent.model && codex.has(agent.model.provider) && supports(model),
	});
	contribute(host, openaiResponsesPlugin.id("persistent-owner"), (part) => {
		part.on(part.registry(PccPersistent), ({ value }) => {
			pcc = value === true;
			mode.changed();
		});
	});
	thingHarness(self, OpenAIResponsesKind, (things) => {
		const routes = things.flatMap(({ ref, thing }) => {
			const route = withTicks(ref, "route");
			return route ? [{ thing, mode: route.mode }] : [];
		});
		codex = new Set(
			routes.filter((r) => r.mode.value === "codex").map((r) => r.thing),
		);
		const watch = againAll(
			...routes.map((r) => againWhen([r.mode], (value) => value)),
		);
		return {
			tools: mode.tools(),
			again(refresh) {
				const stop = [mode.again(refresh), watch(refresh)];
				return () => {
					for (const end of stop) end();
				};
			},
		};
	});
	self.contribute(HarnessPlugins, [
		mode.extension(() => !pcc),
		defineExtension({
			name: openaiResponsesPlugin.id("persistent-effort"),
			hooks: [
				hook(GenerationTask, {
					// PCC may run Persistent instead. Astra still needs its effort off.
					beforeProviderRequest({ model, payload }, api) {
						if (
							api.conversationId === mode.main() &&
							supports(model) &&
							(mode.active() || (pcc && requestIsPersistent(payload)))
						)
							return { payload: persistentEffort(payload) };
					},
				}),
			],
		}),
	]);
	return { isCodex: (provider: string) => codex.has(provider) };
}
