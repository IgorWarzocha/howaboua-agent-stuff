import {
	agentTool,
	contribute,
	defineFacet,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	HarnessPlugins,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { AskSettingsKind } from "./contract.ts";
import { Steering, steer, waitForAnswer, withdraw } from "./delivery.ts";
import { askPlugin } from "./plugin.ts";
import { askParameters, prepare } from "./request.ts";

const GRILL_SECTION = section(
	"ask-grill",
	() =>
		"For `/grill` or a request to grill an idea into a plan, investigate first. Use `ask` for decisions only the user can make. Research between rounds until dismissed. After each round update docs/<short-name>.md with the goal, decisions, tradeoffs, rationale, open questions and next steps. On dismissal summarize the agreement and link the plan. Do not implement without explicit approval.",
);

const FOLD_SECTION = section(
	"ask-fold",
	() =>
		"For `/fold` or a request to fold material into `ask`, default to the latest long report or list. Present it only in one `ask` call. Group coupled points into one prompt per independent decision. Use short titles, evidence, consequences, recommendations and natural choices (default Fix, Defer, Reject for findings). Summarize dispositions briefly and act only within existing authorization.",
);

export default defineFacet((host, _self) => {
	contribute(host, askPlugin.id("worker"), (object) => {
		object.contribute(HarnessPlugins, [
			defineExtension({ name: askPlugin.id("tasks"), tasks: [Steering] }),
		]);
		thingHarness(object, AskSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againAll(
				againWhen([use.enabled], (v) => v),
				againWhen([use.grill], (v) => v),
				againWhen([use.fold], (v) => v),
			);
			if (!use.enabled.value) return { again };

			const askTool = defineTool({
				name: agentTool(AskSettingsKind.name, "ask"),
				description:
					"Ask people for independent decisions or actions in Inbox. Wait by default; steer only while reversible work continues. Handoffs require wait.",
				parameters: askParameters,
				structuredOutputSchema: unknown(),
				executionMode: "sequential",
				replay: "safe",
				async execute(args, api, context) {
					if (!Object.keys(args).length)
						return answered(
							"ask({prompts:[{title,body?,multiple?,choices?:[{label,description?}]}],delivery?:'wait'|'steer',handoff?:boolean}). Wait by default. Steer only while reversible work continues. Handoffs require wait; state action and completion signal. One prompt with disposition choices per review finding. No choices: free text. Other/rephrase is automatic; blank means rephrase or follow up.",
						);
					const input = await api.memo("questions", prepare(args), context);
					return args.delivery === "steer"
						? steer(input, api, context)
						: waitForAnswer(input, api, context);
				},
				cancel: (_args, api, context) => withdraw(api, context),
			});
			const prompt = [
				...(use.grill.value ? [GRILL_SECTION] : []),
				...(use.fold.value ? [FOLD_SECTION] : []),
			];

			return {
				description:
					"Structured user questions and handoffs via Pi Roam's native Inbox.",
				tools: [askTool],
				prompt,
				again,
			};
		});
	});
});
