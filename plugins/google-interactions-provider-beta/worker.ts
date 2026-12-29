import {
	agentTool,
	bool,
	contribute,
	defineFacet,
	obj,
	opt,
} from "@earendil-works/pi-roam/v1";
import { chord, loadProvider } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { GoogleKind, GoogleStatus, GoogleStatusResult } from "./contract.ts";
import { installViewMedia } from "./media.ts";
import { googlePlugin } from "./plugin.ts";
import {
	generateContentApi,
	googleAiUltraProviderId,
	googleProviderId,
	interactionsApi,
	isInteractionsModelId,
} from "./shared/model.ts";
import {
	AudioInputProviders,
	GoogleRecordings,
	MAX_PROMPT_AUDIO_INPUT_BYTES,
} from "./shared/roam-recordings/recordings.ts";
import { googleTransport } from "./shared/transport.js";

export default defineFacet((host, self) => {
	host.serve(GoogleRecordings, {
		compose: (table) => table.map(({ value }) => value),
	});
	let hasUltra = false;
	let hasStudio = false;
	self.contribute(AudioInputProviders, {
		kind: GoogleKind.name,
		hearsAudio: (modelId) =>
			isInteractionsModelId(modelId) || (hasUltra && !hasStudio),
	});
	const viewMedia = installViewMedia(host, self);
	contribute(host, googlePlugin.id("worker"), (object) => {
		const recordingSources = object.registry(GoogleRecordings);
		const resolveRecording = (id: string) => {
			for (const read of recordingSources.value) {
				const wav = read(id);
				if (!wav?.length) continue;
				if (wav.length > MAX_PROMPT_AUDIO_INPUT_BYTES)
					throw new Error("Recording exceeds 50 MiB. Send a shorter clip.");
				return wav;
			}
			return undefined;
		};
		const lifetime = object.open(
			async () => new AbortController(),
			async (controller) => controller.abort(),
		);
		object.contribute(ModelProviderCode, [
			{
				kind: GoogleKind.name,
				async load() {
					const native = await loadProvider("google");
					if (!native) throw new Error("Missing pi-ai Google provider");
					return {
						...native,
						chatApis: [generateContentApi, interactionsApi],
						...googleTransport(
							native,
							lifetime.value.signal,
							viewMedia.resolveMedia,
							resolveRecording,
						),
					};
				},
			},
		]);
		thingHarness(object, GoogleKind, (things) => {
			const hasMediaProviders = viewMedia.syncProviders(things);
			hasUltra = things.some(
				({ ref, granted }) =>
					granted.has("use") &&
					ref.state.value.kind === "live" &&
					ref.info.value.providerType === googleAiUltraProviderId,
			);
			hasStudio = things.some(
				({ ref, granted }) =>
					granted.has("use") &&
					ref.state.value.kind === "live" &&
					ref.info.value.providerType === googleProviderId,
			);
			if (things.length === 0) return {};
			const statusTool = defineTool({
				name: agentTool(GoogleKind.name, "status"),
				description:
					"Inspect accessible Howaboua Google providers, readiness, prompt-cache settings, and optional Google AI Ultra quota.",
				parameters: obj({
					includeUsage: opt(bool()),
				}),
				structuredOutputSchema: GoogleStatusResult,
				replay: "safe",
				async execute(args, _api, context) {
					const result = await chord(
						async (ctx) =>
							(await ctx.get(GoogleStatus, {})).inspect(
								args.includeUsage !== undefined
									? { includeUsage: args.includeUsage }
									: {},
								ctx,
							),
						context,
					);
					return answered(result);
				},
			});
			return {
				description: "Howaboua Google provider readiness and Ultra quota",
				tools: hasMediaProviders ? [statusTool, viewMedia.tool] : [statusTool],
				...(hasMediaProviders ? { hooks: [viewMedia.visibility] } : {}),
			};
		});
	});
});
