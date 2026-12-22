import { type FacetSelf, withTicks } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	GenerationTask,
	type ImageProcessor,
	hook,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CustomRoutesKind,
	OpenAIResponsesKind,
	type CustomRoutes,
} from "../contract.ts";
import { prepareLiteImages } from "../shared/codex-transport.js";
import { isResponsesLiteCompatibleBody } from "../shared/responses-lite.ts";
import {
	applyCodexBody,
	resolveFastModeServiceTier,
	supportsProxyResponsesLite,
} from "./request.ts";

export function customRoutes(self: FacetSelf, images: () => ImageProcessor) {
	let settings: () => CustomRoutes | undefined = () => undefined;
	thingHarness(self, CustomRoutesKind, (things) => {
		const nearest = things.at(-1);
		const use = nearest && withTicks(nearest.ref, "use");
		settings = () =>
			use && {
				rules: use.rules.value,
				verbosity: use.verbosity.value,
				fast: use.fast.value,
				proxyResponsesLite: use.proxyResponsesLite.value,
			};
		return {};
	});

	function override(provider: string, model: string) {
		const current = settings();
		const rule = current?.rules.find(
			(r) => r.provider === provider && r.model === model,
		);
		return (
			rule &&
			current && {
				codexFeatures: rule.enabled,
				verbosityScope: "selected" as const,
				verbosity: current.verbosity,
				fast: current.fast,
				proxyResponsesLite: current.proxyResponsesLite,
			}
		);
	}

	// Durable's hook sees the Thing ID. Our own stream runs after this hook
	// under pi-ai's provider ID and applies its rule alongside header policy.
	const external = new Set<string>();
	thingHarness(self, ModelProvider, (providers) => {
		external.clear();
		for (const { kind, thing } of providers)
			if (kind !== OpenAIResponsesKind.name) external.add(thing);
		return {};
	});
	const externalHook = hook(GenerationTask, {
		async beforeProviderRequest({ model, payload }) {
			if (model.api !== "openai-responses" || !external.has(model.provider))
				return;
			const route = override(model.provider, model.id);
			if (
				!route?.codexFeatures ||
				!isResponsesLiteCompatibleBody(payload) ||
				payload.model !== model.id
			)
				return;
			const responsesLite =
				route.proxyResponsesLite && supportsProxyResponsesLite(model.id);
			const body = applyCodexBody(payload, undefined, false, {
				applyVerbosity: true,
				verbosity: route.verbosity,
				serviceTier: resolveFastModeServiceTier(route.fast, model.id),
				applyRelationship: false,
				responsesLite,
			});
			const key = payload["prompt_cache_key"];
			return {
				payload: responsesLite
					? await prepareLiteImages(
							body,
							images(),
							typeof key === "string" ? key : undefined,
						)
					: body,
			};
		},
	});
	return { override, externalHook };
}
