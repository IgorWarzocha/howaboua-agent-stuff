import {
	agentTool,
	arr,
	contribute,
	defineFacet,
	type IdOf,
	isChordError,
	obj,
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
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	type OpenHarness,
	makeAsAgents,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { GrokKind, GrokProviderStatus, GrokStatus } from "./contract.ts";
import { HostedResultsEntry, ImageKind, type SavedImages } from "./images.ts";
import { grokPlugin } from "./plugin.ts";
import { ImageSources } from "./shared/roam-media/images.ts";
import {
	HOSTED_TOOLS_PROMPT,
	injectHostedTools,
	isObject,
} from "./shared/responses.ts";
import type { GeneratedImage } from "./shared/images.ts";
import { createHostedResults, type HostedResults } from "./shared/results.ts";

const THING_ID_SHAPE = /^[a-zA-Z0-9_-]{6,128}$/;

function isMissingImage(error: unknown): boolean {
	if (!isChordError(error)) return false;
	if (
		error.code === "gone" ||
		error.code === "invalid" ||
		(error.code === "unavailable" &&
			error.message.includes("is not served here"))
	)
		return true;
	if (error.code !== "forbidden") return false;
	const details = error.details;
	if (!details || typeof details !== "object" || !("message" in details))
		return false;
	const message = (
		details as { message?: { namespace?: string; key?: string } }
	).message;
	return message?.namespace === "pi.things" && message?.key === "notReachable";
}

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

const statusTool = defineTool({
	name: agentTool(GrokKind.name, "status"),
	description:
		"Inspect connected Grok Tools provider status, model count, prompt cache, and hosted tools in this session (read-only).",
	parameters: obj({}),
	structuredOutputSchema: obj({ providers: arr(GrokProviderStatus) }),
	replay: "safe",
	execute: async (_args, _api, context) => {
		const data = await chord(
			async (ctx) => (await ctx.get(GrokStatus, {})).inspect({}, ctx),
			context,
		);
		return answered(data);
	},
});

export default defineFacet((host, self) => {
	thingMention(self, ImageKind);
	contribute(host, grokPlugin.id("image-source"), (part) => {
		part.contribute(ImageSources, async (ref, context) => {
			if (ref.startsWith("shot_") || !THING_ID_SHAPE.test(ref))
				return undefined;
			return chord(async (ctx) => {
				try {
					const held = await getThingWith(
						ImageKind,
						ref as IdOf<typeof ImageKind>,
						"read",
						ctx,
					);
					const { format, data } = await held.readImage({}, ctx);
					return {
						format: format === "jpg" ? "jpeg" : format,
						data,
						name: held.name.value,
					};
				} catch (error) {
					if (isMissingImage(error)) return undefined;
					throw error;
				}
			}, context);
		});
	});
	contribute(host, grokPlugin.id("worker"), (object) => {
		const harness = object.registry(SessionHarness);
		thingHarness(object, ImageKind);
		thingHarness(object, GrokKind, (things) =>
			things.length > 0 ? { tools: [statusTool] } : {},
		);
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
