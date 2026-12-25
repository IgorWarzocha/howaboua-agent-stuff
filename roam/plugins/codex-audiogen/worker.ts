import { Buffer } from "node:buffer";
import {
	type Context,
	type JsonObject,
	type JsonValue,
	contribute,
	defineFacet,
	obj,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type {
	ExecutionEnv,
	ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	type InterfaceHeld,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeCodex, ROAM_AUDIOGEN_LOGIN_MESSAGE } from "./auth.ts";
import { AUDIOGEN_TOOL, AudiogenSettingsKind } from "./contract.ts";
import { audiogenPlugin } from "./plugin.ts";
import { isAstraAudioModel } from "./shared/codex-audio/inline-audio.ts";
import { withToolAudioDetails } from "./shared/codex-audio/tool-details.ts";
import { AUDIOGEN_DESCRIPTION } from "./shared/contract.ts";
import { runAudiogen } from "./shared/execute.ts";
import { PccToolPresentation } from "./shared/tool-presentation.ts";
import type { AudiogenHost } from "./shared/types.ts";

const AUDIO_DIRECTORY = ".pi/openai-codex-audio";

function unwrap<T, E>(
	result: { ok: true; value: T } | { ok: false; error: E },
): T {
	if (!result.ok) throw result.error;
	return result.value;
}

function requireEnv(api: ToolExecutionApi): ExecutionEnv {
	if (!api.env) {
		throw new Error(
			"Audiogen requires an execution environment to store audio.",
		);
	}
	return api.env;
}

export default defineFacet((host) => {
	contribute(host, audiogenPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[AUDIOGEN_TOOL]: { alias: "audiogen", exposure: "hidden" },
		});
	});
	contribute(host, audiogenPlugin.id("worker"), (object) => {
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(object, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(object, AudiogenSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againWhen([use.enabled], (v) => v);
			if (!use.enabled.value) return { again };

			const tool = defineTool({
				name: AUDIOGEN_TOOL,
				subject: (
					_args,
					result: { details?: JsonValue | undefined } | undefined,
				): JsonObject => {
					const data = result?.details;
					if (
						data &&
						typeof data === "object" &&
						!Array.isArray(data) &&
						Array.isArray(data["paths"])
					) {
						const paths = data["paths"].filter(
							(p): p is string => typeof p === "string" && p.length > 0,
						);
						if (paths.length > 0 && JSON.stringify({ paths }).length < 950) {
							return { paths };
						}
					}
					return {};
				},
				structuredOutputSchema: str(),
				description: AUDIOGEN_DESCRIPTION,
				parameters: obj({
					action: opt(str()),
					params: opt(obj({}, { open: true })),
				}),
				replay: "unsafe",
				outputLimits: { maxBytes: 32_000, maxLines: Number.MAX_SAFE_INTEGER },
				async execute(args, api, context: Context) {
					context.abortSignal?.throwIfAborted();
					const modelId = (await api.agent(context)).model?.modelId;
					const audiogenHost: AudiogenHost = {
						defaultOutputDir: AUDIO_DIRECTORY,
						loginMessage: ROAM_AUDIOGEN_LOGIN_MESSAGE,
						attachAudio: isAstraAudioModel(modelId),
						getAuth: () => authorizeCodex(providers, api, context),
						async exists(path) {
							const env = requireEnv(api);
							return unwrap(await env.exists(path, context));
						},
						async readFile(path) {
							const env = requireEnv(api);
							const abs = unwrap(await env.absolutePath(path, context));
							const canon = unwrap(await env.canonicalPath(abs, context));
							const info = unwrap(await env.fileInfo(canon, context));
							if (info.kind !== "file") {
								throw new Error(`Not a file: ${path}`);
							}
							return unwrap(await env.readBinaryFile(canon, context));
						},
						async writeFile(path, data) {
							const env = requireEnv(api);
							unwrap(await env.writeFile(path, Buffer.from(data), context));
							return path;
						},
					};
					const res = await runAudiogen(
						args,
						audiogenHost,
						context.abortSignal,
					);
					const details = withToolAudioDetails(
						{
							paths: res.paths,
							...(res.taskId ? { taskId: res.taskId } : {}),
							...(res.voiceId ? { voiceId: res.voiceId } : {}),
						},
						res.audioItems,
					);
					return {
						output: [{ type: "text" as const, text: res.text }],
						structuredOutput: res.text,
						details: details as unknown as JsonValue,
					};
				},
			});
			return {
				description: AUDIOGEN_DESCRIPTION,
				tools: [tool],
				again,
			};
		});
	});
});
