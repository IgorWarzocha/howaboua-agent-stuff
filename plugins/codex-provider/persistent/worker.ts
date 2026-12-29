import {
	agentTool,
	bool,
	contribute,
	type defineFacet,
	nullable,
	obj,
	oneOf,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type Api,
	chord,
	defineExtension,
	GenerationTask,
	hook,
	type Model,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	HarnessPlugins,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type FastRules,
	OpenAIOptions,
	OpenAIResponsesId,
	OpenAIResponsesKind,
	ResponsesMode,
} from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";
import { QuotaSummary } from "../quota/contract.ts";
import { resolveFastModeServiceTier } from "../responses/request.ts";
import { resolveCodexModelFamily } from "../shared/fast-mode.ts";
import { PccPersistent } from "../shared/roam-persistent/contract.ts";
import { createPersistent } from "../shared/roam-persistent/worker.ts";
import { CodexResetsStatus, CodexStatus } from "../status/contract.ts";
import { persistent } from "./contract.ts";
import { persistentEffort, requestIsPersistent } from "./effort.ts";

const STATUS_TOOL = agentTool(OpenAIResponsesKind.name, "status");
const StatusParameters = obj({
	provider: opt(OpenAIResponsesId),
	model: opt(str()),
	refreshQuota: opt(bool()),
});
const StatusOutput = obj({
	provider: OpenAIResponsesId,
	model: nullable(str()),
	mode: ResponsesMode,
	status: oneOf("signedIn", "signInAgain"),
	linked: bool(),
	options: OpenAIOptions,
	resets: CodexResetsStatus,
	quota: nullable(QuotaSummary),
	effectiveFastTier: nullable(oneOf("priority", "ultrafast")),
	fastOverrideActive: bool(),
});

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
	host: Parameters<Parameters<typeof defineFacet>[0]>[0],
	self: Parameters<Parameters<typeof defineFacet>[0]>[1],
	getFastRules: () => FastRules,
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
			return route
				? [{ thing: thing as OpenAIResponsesId, mode: route.mode }]
				: [];
		});
		codex = new Set(
			routes.filter((r) => r.mode.value === "codex").map((r) => r.thing),
		);
		const watch = againAll(
			...routes.map((r) => againWhen([r.mode], (value) => value)),
		);
		const statusTool = defineTool({
			name: STATUS_TOOL,
			description:
				"Inspect non-secret Howaboua Codex provider status, request options, effective fast tier, reset settings, and cached or refreshed subscription quota.",
			parameters: StatusParameters,
			structuredOutputSchema: StatusOutput,
			replay: "safe",
			execute: async (args, api, context) => {
				const agent = await api.agent(context);
				const providerId =
					args.provider ??
					(agent.model && routes.some((r) => r.thing === agent.model?.provider)
						? (agent.model.provider as OpenAIResponsesId)
						: routes.length === 1
							? routes[0]!.thing
							: undefined);
				if (!providerId) {
					throw new Error(
						routes.length > 1
							? "Multiple Howaboua Codex providers are available; specify provider."
							: "No Howaboua Codex provider is available in this session.",
					);
				}
				const modelId =
					args.model ??
					(agent.model?.provider === providerId ? agent.model.modelId : null);
				const snapshot = await chord(
					async (ctx) =>
						(await ctx.get(CodexStatus, {})).inspect(
							{
								provider: providerId,
								...(args.refreshQuota !== undefined
									? { refreshQuota: args.refreshQuota }
									: {}),
							},
							ctx,
						),
					context,
				);
				const codexLike =
					snapshot.mode === "codex" || snapshot.options.codexFeatures;
				const family = modelId
					? (resolveCodexModelFamily(modelId) ?? "other")
					: undefined;
				const override =
					snapshot.mode === "codex" && family
						? getFastRules().find(
								(rule) =>
									rule.provider === providerId && rule.family === family,
							)?.tier
						: undefined;
				const effectiveFastTier =
					codexLike && modelId
						? (resolveFastModeServiceTier(
								snapshot.options.fast,
								modelId,
								override,
							) ?? null)
						: null;
				return answered({
					provider: providerId,
					model: modelId,
					...snapshot,
					effectiveFastTier,
					fastOverrideActive: override !== undefined,
				});
			},
		});
		return {
			description:
				"Howaboua Codex provider status and persistent mode controls",
			tools: [...mode.tools(), ...(routes.length > 0 ? [statusTool] : [])],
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
