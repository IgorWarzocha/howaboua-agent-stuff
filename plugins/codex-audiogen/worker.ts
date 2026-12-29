import { Buffer } from "node:buffer";
import {
	bool,
	type Context,
	contribute,
	defineFacet,
	type JsonObject,
	type JsonValue,
	mayMake,
	obj,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	getThingWith,
	type InterfaceHeld,
	makeAsAgents,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	audioRecordingCache,
	createVirtualAudioHost,
	VIRTUAL_AUDIO_DIR,
} from "./audio-store.ts";
import {
	authorizeCodex,
	hasCodexAudioProvider,
	ROAM_AUDIOGEN_LOGIN_MESSAGE,
} from "./auth.ts";
import {
	AUDIOGEN_STATUS_TOOL,
	AUDIOGEN_TOOL,
	AudiogenSettingsKind,
	type AudioId,
	AudioKind,
	MAX_AUDIO_LATENTS_BASE64_BYTES,
} from "./contract.ts";
import { audiogenPlugin } from "./plugin.ts";
import { formatWavSummary } from "./shared/assets.ts";
import { isAstraAudioModel } from "./shared/codex-audio/inline-audio.ts";
import { withToolAudioDetails } from "./shared/codex-audio/tool-details.ts";
import { AUDIOGEN_DESCRIPTION, AUDIOGEN_DISCOVERY } from "./shared/contract.ts";
import { runAudiogen } from "./shared/execute.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import {
	contributeRecordingSource,
	MAX_PROMPT_AUDIO_INPUT_BYTES,
} from "./shared/roam-recordings/recordings.ts";

const ROAM_AUDIOGEN_DISCOVERY = [
	AUDIOGEN_DISCOVERY,
	"",
	"Roam Audio Things (works in machine-less sessions):",
	"- generate / extend / result / voice(include_preview:true) save clips as session Audio Things and return an Audio Thing ID (optional params.name without .wav).",
	"- extend also accepts params.source_audio_id (an Audio Thing ID with saved continuation latents) instead of source_state_path, auto-stitching with the original clip.",
	"- export: {audio_id, export_path} — explicitly write an Audio Thing's .wav to disk (requires an execution environment; refuses to overwrite existing files).",
	"- Optional params.export_path on generate/extend/result also exports the resulting .wav when an execution environment is attached.",
].join("\n");

const StatusOutput = obj({
	enabled: bool(),
	codexReady: bool(),
	canCreateAudio: bool(),
	hasEnvironment: bool(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(
	params: Record<string, unknown>,
	key: string,
): string | undefined {
	const value = params[key];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(`${key} must be a non-empty string.`);
	}
	return value.trim();
}

function defaultClipName(
	explicitName: string | undefined,
	taskId: string | undefined,
	voiceId: string | undefined,
	action: string,
): string {
	const base =
		explicitName
			?.replace(/\.wav$/i, "")
			.replace(/\s+/g, " ")
			.trim() ||
		(action === "voice" && voiceId
			? `Voice ${voiceId}`
			: taskId
				? `Audio ${taskId.slice(-8)}`
				: `Audio ${crypto.randomUUID().slice(0, 8)}`);
	return `${base}.wav`;
}

export default defineFacet((host, self) => {
	const recordings = audioRecordingCache();
	contributeRecordingSource(self, recordings.read);

	thingMention(self, AudioKind, {
		async expand(audio, _budget, ctx) {
			const read = withTicks(audio, "read");
			if (!read) return { kind: "unavailable" as const };
			const clip = await read.readAudio({}, ctx);
			const metaParts = [
				`Audio clip (${clip.format})`,
				clip.summary ? clip.summary : undefined,
				clip.durationSeconds !== null
					? `${clip.durationSeconds.toFixed(2)}s`
					: undefined,
				audio.state.value.kind === "live" && read.hasState.value
					? "continuation latents available"
					: undefined,
			].filter(Boolean);
			const meta = metaParts.join(" · ");
			const wav = Buffer.from(clip.data, "base64");
			if (
				wav.byteLength > 0 &&
				wav.byteLength <= MAX_PROMPT_AUDIO_INPUT_BYTES
			) {
				const recId = recordings.put(wav);
				return {
					kind: "expanded" as const,
					content: [
						{ type: "text" as const, text: `[audio:${recId}]\n${meta}` },
					],
				};
			}
			return {
				kind: "expanded" as const,
				content: [{ type: "text" as const, text: meta }],
			};
		},
	});

	contribute(host, audiogenPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[AUDIOGEN_TOOL]: { alias: "audiogen", exposure: "hidden" },
			[AUDIOGEN_STATUS_TOOL]: {
				alias: "audiogen_status",
				exposure: "deferred",
			},
		});
	});

	contribute(host, audiogenPlugin.id("worker"), (object) => {
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(object, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(object, AudioKind);
		thingHarness(object, AudiogenSettingsKind, (things, { here }) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againWhen([use.enabled], (v) => v);

			const statusTool = defineTool({
				name: AUDIOGEN_STATUS_TOOL,
				description:
					"Inspect effective Codex Audiogen settings, Codex OAuth readiness, Audio Thing permission, and environment availability (read-only).",
				parameters: obj({}),
				structuredOutputSchema: StatusOutput,
				replay: "safe",
				async execute(_args, api) {
					return answered({
						enabled: use.enabled.value,
						codexReady: hasCodexAudioProvider(providers),
						canCreateAudio: Boolean(
							here.makes && mayMake(here.makes.value, AudioKind),
						),
						hasEnvironment: Boolean(api.env),
					});
				},
			});

			if (!use.enabled.value) {
				return {
					description: "Codex Audiogen (disabled here; inspect status)",
					tools: [statusTool],
					again,
				};
			}

			const tool = defineTool({
				name: AUDIOGEN_TOOL,
				subject: (
					_args,
					result: { details?: JsonValue | undefined } | undefined,
				): JsonObject => {
					const data = result?.details;
					if (!isRecord(data)) return {};
					const out: JsonObject = {};
					if (Array.isArray(data["ids"])) {
						const ids = data["ids"].filter(
							(id): id is string => typeof id === "string" && id.length > 0,
						);
						if (ids.length > 0 && JSON.stringify({ ids }).length < 950) {
							out["ids"] = ids;
						}
					}
					if (Array.isArray(data["paths"])) {
						const paths = data["paths"].filter(
							(p): p is string => typeof p === "string" && p.length > 0,
						);
						if (paths.length > 0 && JSON.stringify({ paths }).length < 950) {
							out["paths"] = paths;
						}
					}
					return out;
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
					const action = args.action?.trim();
					const rawParams = isRecord(args.params) ? args.params : {};

					if (!action && Object.keys(rawParams).length === 0) {
						return answered(ROAM_AUDIOGEN_DISCOVERY);
					}

					async function checkExportPath(exportPath: string) {
						const env = api.env;
						if (!env) {
							throw new Error("Export requires an execution environment.");
						}
						if (!exportPath.toLowerCase().endsWith(".wav")) {
							throw new Error("Use the original file extension: .wav");
						}
						const exists = await env.exists(exportPath, context);
						if (!exists.ok) throw exists.error;
						if (exists.value) {
							throw new Error("Export file already exists.");
						}
						return env;
					}

					async function exportClipToDisk(
						exportPath: string,
						wavBytes: Uint8Array,
					) {
						const env = await checkExportPath(exportPath);
						const written = await env.writeFile(
							exportPath,
							Buffer.from(wavBytes),
							context,
						);
						if (!written.ok) throw written.error;
					}

					if (action === "export") {
						const audioId = optionalString(rawParams, "audio_id") as
							| AudioId
							| undefined;
						const exportPath = optionalString(rawParams, "export_path");
						if (!audioId || !exportPath) {
							throw new Error("export requires audio_id and export_path.");
						}
						const clip = await chord(
							async (ctx) =>
								(await getThingWith(AudioKind, audioId, "read", ctx)).readAudio(
									{},
									ctx,
								),
							context,
						);
						await exportClipToDisk(
							exportPath,
							Buffer.from(clip.data, "base64"),
						);
						const text = `Exported audio: ${exportPath}`;
						return {
							output: [{ type: "text" as const, text }],
							structuredOutput: text,
							details: { paths: [exportPath] } as JsonValue,
						};
					}

					const createsAudio =
						action === "generate" ||
						action === "extend" ||
						action === "result" ||
						(action === "voice" && rawParams["include_preview"] === true);
					if (
						createsAudio &&
						(!here.makes || !mayMake(here.makes.value, AudioKind))
					) {
						throw new Error(
							"Audio creation is not permitted in this session. No request sent.",
						);
					}

					const explicitName = optionalString(rawParams, "name");
					const exportPath = optionalString(rawParams, "export_path");
					if (createsAudio && exportPath) await checkExportPath(exportPath);
					const sourceAudioId = optionalString(rawParams, "source_audio_id") as
						| AudioId
						| undefined;

					const forwardParams: Record<string, unknown> = { ...rawParams };
					delete forwardParams["name"];
					delete forwardParams["export_path"];
					delete forwardParams["source_audio_id"];
					// Output is persisted as a session Audio Thing, never directly to arbitrary disk paths.
					delete forwardParams["output_path"];

					const seed: Record<string, Uint8Array> = {};
					if (sourceAudioId) {
						if (action !== "extend") {
							throw new Error("source_audio_id is only supported for extend.");
						}
						if (
							optionalString(forwardParams, "voice_id") ||
							optionalString(forwardParams, "source_state_path")
						) {
							throw new Error(
								"extend requires exactly one of voice_id, source_audio_id, or source_state_path.",
							);
						}
						const source = await chord(async (ctx) => {
							const ref = await getThingWith(
								AudioKind,
								sourceAudioId,
								"read",
								ctx,
							);
							const [audio, state] = await Promise.all([
								ref.readAudio({}, ctx),
								ref.readState({}, ctx),
							]);
							return { audio, state };
						}, context);
						if (!source.state.stateData) {
							throw new Error(
								`Audio Thing ${sourceAudioId} has no continuation latents (.dat) saved and cannot be extended.`,
							);
						}
						const seedDat = `${VIRTUAL_AUDIO_DIR}/source.dat`;
						const seedWav = `${VIRTUAL_AUDIO_DIR}/source.wav`;
						seed[seedDat] = Buffer.from(source.state.stateData, "base64");
						seed[seedWav] = Buffer.from(source.audio.data, "base64");
						forwardParams["source_state_path"] = seedDat;
					}

					const modelId = (await api.agent(context)).model?.modelId;
					const { host: audiogenHost, captured } = createVirtualAudioHost({
						loginMessage: ROAM_AUDIOGEN_LOGIN_MESSAGE,
						attachAudio: isAstraAudioModel(modelId),
						getAuth: () => authorizeCodex(providers, api, context),
						env: api.env,
						context,
						seed,
					});

					const res = await runAudiogen(
						{
							...(action ? { action } : {}),
							params: forwardParams,
						},
						audiogenHost,
						context.abortSignal,
					);

					const assets = captured();
					const ids: string[] = [];
					const exportedPaths: string[] = [];
					const lines: string[] = [];

					if (assets.wav) {
						const wavBytes = assets.wav.bytes;
						const info = formatWavSummary(wavBytes);
						const rawStateBase64 = assets.dat
							? Buffer.from(assets.dat.bytes).toString("base64")
							: undefined;
						const latentsTooLarge =
							rawStateBase64 !== undefined &&
							rawStateBase64.length > MAX_AUDIO_LATENTS_BASE64_BYTES;
						const stateData = latentsTooLarge ? undefined : rawStateBase64;
						const clipName = defaultClipName(
							explicitName,
							res.taskId,
							res.voiceId,
							action ?? "audio",
						);
						const audioId = await chord(
							(ctx) =>
								makeAsAgents(
									here,
									undefined,
									AudioKind,
									{
										name: clipName,
										input: {
											format: "wav" as const,
											data: Buffer.from(wavBytes).toString("base64"),
											...(info.durationSeconds !== undefined
												? { durationSeconds: info.durationSeconds }
												: {}),
											summary: info.summary,
											...(stateData ? { stateData } : {}),
											...(res.taskId ? { taskId: res.taskId } : {}),
											...(res.voiceId ? { voiceId: res.voiceId } : {}),
										},
									},
									ctx,
								),
							context,
						);
						ids.push(audioId);
						lines.push(
							`Audio Thing ID: ${audioId} (${clipName}, ${info.summary})`,
						);
						if (stateData) {
							lines.push(
								`Continuation latents saved (pass source_audio_id: "${audioId}" to extend).`,
							);
						} else if (latentsTooLarge) {
							lines.push(
								"Note: continuation latents (.dat) exceeded the storage cap and were omitted.",
							);
						}
						if (res.taskId) lines.push(`Task ID: ${res.taskId}`);
						if (res.voiceId) lines.push(`Voice ID: ${res.voiceId}`);
						if (exportPath) {
							try {
								await exportClipToDisk(exportPath, wavBytes);
								exportedPaths.push(exportPath);
								lines.push(`Exported WAV: ${exportPath}`);
							} catch (error) {
								context.abortSignal?.throwIfAborted();
								const reason =
									error instanceof Error ? error.message : String(error);
								lines.push(
									`WAV export failed: ${reason} Retry export with audio_id: "${audioId}" and export_path. Do not regenerate.`,
								);
							}
						}
					} else {
						lines.push(res.text);
					}

					const text = lines.join("\n");
					const details = withToolAudioDetails(
						{
							...(ids.length ? { ids } : {}),
							...(exportedPaths.length ? { paths: exportedPaths } : {}),
							...(res.taskId ? { taskId: res.taskId } : {}),
							...(res.voiceId ? { voiceId: res.voiceId } : {}),
						},
						res.audioItems,
					);
					return {
						output: [{ type: "text" as const, text }],
						structuredOutput: text,
						details: details as unknown as JsonValue,
					};
				},
			});

			return {
				description: AUDIOGEN_DESCRIPTION,
				tools: [statusTool, tool],
				again,
			};
		});
	});
});
