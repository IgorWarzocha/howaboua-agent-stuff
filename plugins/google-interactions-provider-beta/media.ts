import {
	agentTool,
	contribute,
	type defineFacet,
	described,
	opt,
	obj,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	GenerationTask,
	hook,
	ProviderDoc,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HeldThing,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { GoogleKind } from "./contract.ts";
import { googlePlugin } from "./plugin.ts";
import { mediaCache } from "./media/cache.ts";
import {
	googleAiUltraProviderId,
	googleProviderId,
	isInteractionsModelId,
} from "./shared/model.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";

const name = agentTool(GoogleKind.name, "view-media");

export function installViewMedia(
	...[host]: Parameters<Parameters<typeof defineFacet>[0]>
) {
	const cache = mediaCache(name);
	// Reauthentication can change the provider type without changing the Thing ID.
	const providers = new Map<string, () => string | undefined>();
	function viewMediaFor(provider: string, modelId: string) {
		const type = providers.get(provider)?.();
		return (
			type === googleAiUltraProviderId ||
			(type === googleProviderId && isInteractionsModelId(modelId))
		);
	}
	contribute(host, googlePlugin.id("media"), (part) => {
		part.contribute(PccToolPresentation, {
			[name]: { exposure: "direct", viewMediaFor },
		});
	});
	const tool = defineTool({
		name,
		direct: true,
		description:
			"Image Thing or local image, audio or video → automatic attachment and text label",
		parameters: obj({
			path: opt(str()),
			image: opt(described(str(), "Image Thing ID instead of path")),
		}),
		structuredOutputSchema: str(),
		replay: "unsafe",
		subject: (_args, outcome) => {
			const details = outcome?.details;
			return details && typeof details === "object" && !Array.isArray(details)
				? details
				: {};
		},
		async execute({ path, image }, api, context) {
			const { model } = await api.agent(context);
			if (!model || !viewMediaFor(model.provider, model.modelId))
				throw new Error(
					"view_media requires an active Gemini Interactions model on Google AI Studio or Google AI Ultra.",
				);
			if ((path === undefined) === (image === undefined))
				throw new Error("Provide either path or image (Image Thing ID)");
			const doc = await api.snapshot(ProviderDoc, api.conversationId, context);
			if (!doc?.sessionId)
				throw new Error("Missing provider session for view_media");
			if (path === undefined) {
				if (!image) throw new Error("Provide an Image Thing ID");
				return cache.attachImage(image, doc.sessionId, context);
			}
			if (!api.env)
				throw new Error("view_media requires an execution environment");
			return cache.attachFile(api.env, path, doc.sessionId, context);
		},
	});
	const visibility = hook(GenerationTask, {
		async beforeRequest({ messages }, api, context) {
			const { model } = await api.agent(context);
			if (model && viewMediaFor(model.provider, model.modelId)) return;
			return {
				messages: messages.map((message) => {
					if (message.role !== "system") return message;
					const next = { ...message };
					if (next.toolsAdded)
						next.toolsAdded = next.toolsAdded.filter((t) => t.name !== name);
					if (next.toolsRemoved)
						next.toolsRemoved = next.toolsRemoved.filter(
							(t) => t.name !== name,
						);
					return next;
				}),
			};
		},
	});
	function syncProviders(things: readonly HeldThing<typeof GoogleKind>[]) {
		providers.clear();
		for (const { thing, ref, granted } of things)
			if (granted.has("use"))
				providers.set(thing, () =>
					ref.state.value.kind === "live"
						? ref.info.value.providerType
						: undefined,
				);
		return providers.size > 0;
	}
	return {
		resolveMedia: cache.resolveMedia,
		tool,
		visibility,
		syncProviders,
	};
}
