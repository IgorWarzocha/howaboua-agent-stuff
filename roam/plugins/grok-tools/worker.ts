import {
	contribute,
	defineFacet,
	type Provider,
	type Context,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	type ConversationId,
	defineExtension,
	GenerationTask,
	hook,
	loadProvider,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	makeAsAgents,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { GrokKind } from "./contract.ts";
import { HostedResultsEntry, ImageKind, type SavedImages } from "./images.ts";
import { grokPlugin } from "./plugin.ts";
import {
	HOSTED_TOOLS_PROMPT,
	injectHostedTools,
	isObject,
} from "./shared/responses.ts";
import type { GeneratedImage } from "./shared/images.ts";
import { createHostedResults, type HostedResults } from "./shared/results.ts";

// Keep originals in memory until Durable accepts this attempt, not in conversation entries.
function collector() {
	return createHostedResults<GeneratedImage>(async (image) => image);
}
type Collector = ReturnType<typeof collector>;
function hostedProvider(
	native: Provider,
	requests: WeakMap<object, () => Collector>,
): Provider {
	return {
		...native,
		streamSimple(model, context, options) {
			if (!options?.onPayload || model.api !== "openai-responses")
				return native.streamSimple(model, context, options);
			let turn: Collector | undefined;
			return native.streamSimple(model, context, {
				...options,
				async onPayload(payload, target) {
					const replacement = await options.onPayload?.(payload, target);
					const body = replacement ?? payload;
					if (!isObject(body)) return replacement;
					const run =
						requests.get(body) ??
						(isObject(payload) ? requests.get(payload) : undefined);
					if (!run) return replacement;
					const injected = injectHostedTools(body, model.id);
					if (!injected) return replacement;
					turn = run();
					turn.startTurn();
					const instructions = body["instructions"];
					return {
						...injected,
						instructions:
							typeof instructions === "string"
								? instructions + "\n\n" + HOSTED_TOOLS_PROMPT
								: HOSTED_TOOLS_PROMPT,
					};
				},
				async onProviderStreamEvent(event, target) {
					await options.onProviderStreamEvent?.(event, target);
					await turn?.collect(event);
				},
			});
		},
	};
}
async function saveImages(
	open: OpenHarness,
	originals: HostedResults<GeneratedImage>["images"],
	context: Context,
) {
	const here = open.objects?.here;
	const images: SavedImages = [];
	for (const image of originals) {
		if ("error" in image) {
			images.push(image);
			continue;
		}
		try {
			if (!here) throw new Error("Session unavailable");
			const id = await chord(
				(ctx) =>
					makeAsAgents(
						here,
						undefined,
						ImageKind,
						{
							name:
								"Grok " +
								crypto.randomUUID().slice(0, 8) +
								"." +
								image.extension,
							input: {
								format: image.extension,
								data: image.bytes.toString("base64"),
							},
						},
						ctx,
					),
				context,
			);
			images.push({ id });
		} catch {
			images.push({
				error: "Could not save the Grok image in this session.",
			});
		}
	}
	return images;
}
export default defineFacet((host) => {
	contribute(host, grokPlugin.id("worker"), (object) => {
		const harness = object.registry(SessionHarness);
		thingHarness(object, ImageKind);
		thingHarness(object, GrokKind);
		const requests = new WeakMap<object, () => Collector>();
		const runs = new Map<ConversationId, Collector>();
		object.contribute(ModelProviderCode, [
			{
				kind: GrokKind.name,
				async load() {
					const native = await loadProvider("xai");
					if (!native) throw new Error("Missing pi-ai xAI provider");
					return hostedProvider(native, requests);
				},
			},
		]);
		object.contribute(HarnessPlugins, [
			defineExtension({
				name: grokPlugin.id("results"),
				hooks: [
					hook(GenerationTask, {
						beforeProviderRequest({ model, payload }, api) {
							if (model.api !== "openai-responses" || !isObject(payload))
								return;
							// Only this kind's stream claims a generation payload. Warming and compaction skip this hook.
							const { conversationId } = api;
							requests.set(payload, () => {
								const run = runs.get(conversationId) ?? collector();
								runs.set(conversationId, run);
								return run;
							});
						},
						async afterResponse(message, api, context) {
							const result = runs
								.get(api.conversationId)
								?.endTurn(message.stopReason);
							if (!result) return;
							const open = harness.value;
							if (!open || open.closing) return;

							const conv = await open.durable.conversation(
								api.conversationId,
								context,
							);
							if (!conv) return;
							const images = await saveImages(open, result.images, context);
							await conv.commit(
								(tx) =>
									tx.appendEntry(HostedResultsEntry, api.conversationId, {
										data: { images, sources: result.sources },
									}),
								context,
							);
						},
						onRunEnd(_, api) {
							runs.delete(api.conversationId);
						},
					}),
				],
			}),
		]);
	});
});
