import {
	agentTool,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	contribute,
	defineFacet,
	forbidden,
	int,
	obj,
	type SessionId,
	SessionRequests,
	str,
	until,
	untilAborted,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	ModelProvider,
	SessionModels,
} from "@earendil-works/pi-roam/v1/providers";
import {
	admitBySessionAccess,
	type Conversation,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	type InterfaceHeld,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeVoice, voiceReadiness } from "./auth.ts";
import { voiceChannel } from "./channel.ts";
import {
	VoiceSettingsKind,
	VoiceChannel,
	type VoiceEvent,
} from "./contract.ts";
import { spokenPrompts } from "./ask-prompts.ts";
import { callRecord, type SpokenTasks, taskDelivery } from "./conversation.ts";
import { voicePlugin } from "./plugin.ts";
import {
	alternateVoice,
	defaultRecordings,
	type VoiceSettings,
} from "./settings.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import {
	type AudioInputCapability,
	AudioInputProviders,
	contributeRecordingSource,
} from "./shared/roam-recordings/recordings.ts";
import { VoicePrompts } from "./shared/roam-voice/prompts.ts";
import {
	toolbox,
	type VoiceTool,
	voiceToolProblem,
	VoiceTools,
} from "./tools.ts";
import { DEFAULT_NATIVE_AUDIO_SECTION } from "./shared/settings.ts";
import {
	hearsRecordings,
	record as recordAudio,
	recordingExpander,
	recordingStore,
} from "./recordings.ts";
import { liveCalls, TRANSFER_TOOL, transferTool } from "./transfer.ts";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { summarizeVoiceContext } from "./summary.ts";
import { personaInstructions, personaVoice, VoicePersonas } from "./persona.ts";
import { callInstructions } from "./prompt.ts";
import { followVoiceProgress } from "./progress.ts";

import { start as openai } from "./openai.ts";
import { start as grok } from "./grok.ts";
import { start as gemini } from "./gemini.ts";
import { listen, start as dictation } from "./dictation.ts";
const adapters = { openai, grok, gemini, dictation };

const STATUS_TOOL = agentTool(VoiceSettingsKind.name, "status");
const ReadinessSchema = obj({ ready: bool(), required: str() });
const StatusOutput = obj({
	provider: str(),
	voice: str(),
	dictationMode: str(),
	sendOnFinish: bool(),
	recordings: obj({ enabled: bool(), keepDays: int() }),
	customVocabulary: bool(),
	vocabulary: arr(str()),
	promptConfigured: bool(),
	contextMode: str(),
	readiness: obj({ call: ReadinessSchema, dictation: ReadinessSchema }),
});

function activeVoiceName(settings: VoiceSettings): string {
	switch (settings.provider) {
		case "openai":
			return settings.openai.model === "codex-live-1.1"
				? settings.openai.v3Voice
				: settings.openai.model === "api-live-1.1"
					? settings.openai.liveVoice
					: settings.openai.realtimeVoice;
		case "grok":
			return settings.grok.voice;
		case "gemini":
			return settings.gemini.voice;
	}
}

export default defineFacet((host, self) => {
	let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
	thingHarness(self, ModelProvider, (held) => {
		providers = held;
		return {};
	});
	let currentSettings: VoiceSettings | null = null;
	/** Set up for this chat alone, so the voice in there is meant. */
	let ownSettings = false;
	const listeners = new Set<() => void>();
	function publish(settings: VoiceSettings | null) {
		currentSettings = settings;
		for (const sync of listeners) sync();
	}
	const calls = liveCalls();
	let sessionSettings: () => SessionSettings | undefined | null = () =>
		undefined;
	contribute(host, voicePlugin.id("transfers"), (part) => {
		const state = part.registry(SessionSettings);
		sessionSettings = () => state.value;
	});
	contribute(host, voicePlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[TRANSFER_TOOL]: { alias: "transfer_call", exposure: "deferred" },
		});
	});
	thingHarness(self, VoiceSettingsKind, (things, { here }) => {
		const nearest = things.at(-1);
		const use = nearest && withTicks(nearest.ref, "use");
		if (!use) return {};
		const value = use.settings.value;
		ownSettings = nearest.depth === 0;
		const observe = againWhen([use.settings], JSON.stringify);
		return {
			description:
				"Voice calls and dictation: inspect status or pass the caller to another agent.",
			tools: [
				defineTool({
					name: STATUS_TOOL,
					description:
						"Reads effective non-secret Live Voice settings and call/dictation provider readiness for this session.",
					parameters: obj({}),
					structuredOutputSchema: StatusOutput,
					replay: "safe",
					execute: async () => {
						const now = use.settings.value;
						const recordings = now.recordings ?? defaultRecordings;
						const contextMode =
							typeof now.context.model === "string"
								? now.context.model
								: `${now.context.model.provider}/${now.context.model.modelId}`;
						return answered({
							provider: now.provider,
							voice: activeVoiceName(now),
							dictationMode: now.dictationMode,
							sendOnFinish: now.sendOnFinish ?? false,
							recordings: {
								enabled: recordings.enabled,
								keepDays: recordings.keepDays,
							},
							customVocabulary: now.gemini.customVocabulary,
							vocabulary: [...now.gemini.vocabulary],
							promptConfigured: now.prompt !== null,
							contextMode,
							readiness: {
								call: voiceReadiness(providers, now, "call"),
								dictation: voiceReadiness(providers, now, "dictation"),
							},
						});
					},
				}),
				transferTool({
					session: here.info.value.workspace as SessionId,
					sessionName: () => here.info.value.name,
					settings: () => sessionSettings(),
					calls,
				}),
			],
			again(refresh) {
				publish(value);
				const stop = observe(refresh);
				return () => {
					stop();
					if (currentSettings === value) publish(null);
				};
			},
		};
	});
	const REQUEST_POLL_MS = 2000;
	const prompts = spokenPrompts();
	contribute(host, voicePlugin.id("ask-prompts"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		const requests = part.get(SessionRequests, {
			session: runtime.value.session,
		});
		let alive = false;
		let baselined = false;
		let timer: ReturnType<typeof setInterval> | undefined;
		let polling = false;
		let liveCtx: Context | undefined;

		const stopPolling = () => {
			if (timer !== undefined) {
				clearInterval(timer);
				timer = undefined;
			}
			baselined = false;
		};

		const pollOnce = async () => {
			if (!alive || !liveCtx || polling || !prompts.hasCalls()) return;
			if (requests.state.value.kind !== "live") return;
			polling = true;
			const baseline = !baselined;
			try {
				const page = await requests.page({ closed: false, limit: 20 }, liveCtx);
				if (!alive || !prompts.hasCalls()) return;
				baselined = true;
				prompts.syncRequests(page.rows, { baseline });
			} catch {
				// Transient link/server failure: skip this tick; next active tick retries.
			} finally {
				polling = false;
			}
		};

		const startPolling = () => {
			if (!alive || timer !== undefined || !prompts.hasCalls()) return;
			void pollOnce();
			timer = setInterval(() => {
				void pollOnce();
			}, REQUEST_POLL_MS);
			timer.unref?.();
		};

		prompts.setActiveObserver((active) => {
			if (active) startPolling();
			else stopPolling();
		});

		part.onLive(async (ctx) => {
			alive = true;
			liveCtx = ctx;
			if (prompts.hasCalls()) startPolling();
			try {
				await untilAborted(ctx);
			} finally {
				alive = false;
				liveCtx = undefined;
				stopPolling();
				prompts.setActiveObserver(undefined);
			}
		});

		part.contribute(VoicePrompts, prompts.report);
	});
	host.serve(VoicePersonas, {
		compose: (table) => () => {
			const active = table
				.map(({ value }) => value())
				.filter((persona): persona is NonNullable<typeof persona> => !!persona);
			if (!active.length) return undefined;
			if (active.length === 1) return active[0];
			const name = active.find((p) => p.name.trim())?.name ?? active[0]!.name;
			return {
				name,
				about: async () => {
					const parts = await Promise.all(
						active.map((p) => p.about().catch(() => "")),
					);
					return parts
						.map((text) => text.trim())
						.filter(Boolean)
						.join("\n\n");
				},
			};
		},
	});
	host.serve(VoiceTools, {
		compose(table, { report }) {
			const tools: VoiceTool[] = [];
			for (const { plugin, value } of table)
				for (const tool of value) {
					const problem = voiceToolProblem(tool, tools);
					if (problem) report({ message: problem, plugins: [plugin] });
					else tools.push(tool);
				}
			return tools;
		},
	});
	host.serve(AudioInputProviders, {
		compose: (table) =>
			table
				.map(({ value }) => value)
				.filter((value): value is AudioInputCapability => value !== undefined),
	});
	let folder = () => "";
	let openHarness: () => OpenHarness | undefined = () => undefined;
	let audioCapabilities: () => readonly AudioInputCapability[] = () => [];
	async function hears(target: Conversation | undefined, ctx: Context) {
		const model = target && (await target.agent(ctx)).model;
		return (
			!!model &&
			hearsRecordings(
				audioCapabilities(),
				providers.find((item) => item.thing === model.provider)?.kind,
				model.modelId,
			)
		);
	}
	const recordings = recordingStore(
		() => folder(),
		() =>
			currentSettings?.recordings?.keepDays ??
			DEFAULT_NATIVE_AUDIO_SECTION.retentionDays,
	);
	contribute(host, voicePlugin.id("recordings"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		folder = () => runtime.value.dir;
		const harness = part.registry(SessionHarness);
		openHarness = () => harness.value;
		const audioInput = part.registry(AudioInputProviders);
		audioCapabilities = () => audioInput.value;
		contributeRecordingSource(part, recordings.read);
	});
	recordingExpander(self, recordings, async (conversation, ctx) =>
		hears(
			await openHarness()?.durable.conversation(
				conversationId(conversation),
				ctx,
			),
			ctx,
		),
	);
	const callers = new Map<string, number>();
	host.serve(
		VoiceChannel,
		({ session, conversation }, principal, _grant, obj) => {
			const models = obj.get(SessionModels, {
				workspace: session,
				agents: "own",
			});
			const code = obj.registry(ModelProviderCode);
			const harness = obj.registry(SessionHarness);
			const state = obj.registry(SessionSettings);
			const voiceTools = obj.registry(VoiceTools);
			const personas = obj.registry(VoicePersonas);
			const output = obj.events<VoiceEvent>();
			const channel = voiceChannel(
				(event) => output.emit(event),
				async (request, transport, active) => {
					if (principal?.kind !== "person")
						throw forbidden("Only people can start Live Voice.");
					// A passed caller still holds the call they are leaving.
					const { mode, offer, arrival } = request;
					const held = callers.get(principal.person) ?? 0;
					if (held && !arrival)
						throw new Error(
							"Stop Live Voice in the other tab or conversation first.",
						);
					callers.set(principal.person, held + 1);
					const { signal } = transport;
					signal.addEventListener(
						"abort",
						() => {
							const left = (callers.get(principal.person) ?? 1) - 1;
							if (left) callers.set(principal.person, left);
							else callers.delete(principal.person);
						},
						{ once: true },
					);
					const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
					if (!currentSettings)
						throw forbidden("Live Voice settings unavailable.");
					const persona = mode === "call" ? personas.value?.() : undefined;
					const settings =
						persona && !ownSettings
							? personaVoice(currentSettings, persona.name)
							: arrival?.alternate
								? alternateVoice(currentSettings)
								: currentSettings;
					const rtc = mode === "call" && settings.provider === "openai";
					if (rtc !== !!offer)
						throw new Error("Unexpected voice connection type.");
					const open = await until(harness, (value) => !!value, ctx);
					if (!open) throw new Error("Session unavailable.");
					await open.ready(ctx);
					const current = state.value;
					if (
						!current?.known ||
						current.ended ||
						current.conversations.get(conversation)?.archived
					)
						throw new Error("Conversation unavailable.");
					const target = await open.durable.conversation(
						conversationId(conversation),
						ctx,
					);
					if (!target) throw new Error("Conversation unavailable.");
					if (
						mode === "dictation" &&
						settings.recordings?.enabled &&
						(await hears(target, ctx))
					)
						return {
							live: await listen(transport, (fail) =>
								recordAudio(recordings.save, fail),
							),
						};
					const currentProvider = (await target.agent(ctx)).model?.provider;
					const auth = await authorizeVoice(
						providers,
						ctx,
						settings,
						mode,
						session,
						currentProvider,
					);
					const tasks: SpokenTasks = { pending: 0, answered: new Set() };
					let context = "";
					if (mode === "call" && settings.context.model !== "off") {
						transport.emit({
							type: "notice",
							message: "Summarising conversation",
						});
						const summarize = () =>
							summarizeVoiceContext({
								models,
								providers,
								code: code.value,
								target,
								settings,
								ctx,
								signal,
							});
						context = await summarize();
						transport.emit({ type: "notice", message: "Connecting" });
						const stop = await followVoiceProgress({
							target,
							open,
							settings: state,
							ctx,
							active,
							tasks,
							forwardReasoningSummaries:
								settings.context.forwardReasoningSummaries ?? true,
							contextReplaced() {
								if (settings.context.refreshAfterCompaction === false) return;
								void summarize()
									.then((summary) => {
										if (summary)
											active()?.background?.(
												"Updated summary of the conversation, background only:\n" +
													summary,
											);
									})
									.catch(() =>
										transport.emit({
											type: "notice",
											message: "Could not refresh voice context.",
										}),
									);
							},
						});
						if (signal.aborted) stop();
						else signal.addEventListener("abort", stop, { once: true });
					}
					if (arrival) {
						context = [
							context,
							"The caller was just passed here from " +
								arrival.from.name +
								". This is arrival context, not a request." +
								(arrival.note.trim() ? "\n" + arrival.note.trim() : ""),
						]
							.filter(Boolean)
							.join("\n\n");
						await transport.takeOver();
					}
					const start =
						adapters[mode === "dictation" ? mode : settings.provider];
					signal.throwIfAborted();
					const record = callRecord(
						target,
						principal.person,
						principal.name,
						arrival &&
							(arrival.from.session === session
								? { agent: arrival.from.agent }
								: { session: arrival.from.session }),
					);
					const deliver = taskDelivery(
						open,
						conversation,
						{
							kind: "person",
							person: principal.person,
							name: principal.name,
						},
						ctx,
						active,
						tasks,
						(pending) => transport.emit({ type: "tasks", pending }),
					);
					let spoke = () => {};
					const live = await start({
						...transport,
						settings,
						auth,
						context,
						...(offer ? { offer } : {}),
						refreshAuth: () =>
							authorizeVoice(
								providers.filter((item) => item.thing === auth.providerId),
								ctx,
								settings,
								mode,
								session,
							),
						said: record.said,
						overheard: record.overheard,
						working: () => tasks.pending > 0,
						spent: (model, usage) =>
							void record.spent(auth.providerId + "/" + model, usage),
						instructions:
							mode === "call"
								? callInstructions(
										settings,
										persona ? await personaInstructions(persona) : "",
									)
								: "",
						arrived: !!arrival,
						tools: toolbox(voiceTools.value ?? [], settings.provider, {
							session,
							conversation,
							person: principal.person,
							signal,
						}),
						delegate(...task) {
							spoke();
							return deliver(...task);
						},
					});
					if (mode === "call" && !signal.aborted) {
						prompts.join(live);
						const call = calls.join(conversation, transport.move);
						spoke = call.spoke;
						signal.addEventListener(
							"abort",
							() => {
								prompts.leave(live);
								call.leave();
							},
							{ once: true },
						);
					}
					return mode === "call"
						? {
								live,
								notice: (state) =>
									record.notice(
										state,
										state === "active" ? arrival : undefined,
									),
							}
						: { live };
				},
			);
			const config = obj.writable(currentSettings);
			const sync = () => config.set(currentSettings);
			obj.open(
				async () => {
					listeners.add(sync);
					sync();
				},
				() => {
					listeners.delete(sync);
					void channel.close();
				},
			);
			return {
				controls: () =>
					obj.derive(
						[config],
						([settings]) =>
							settings && {
								provider: settings.provider,
								dictationMode: settings.dictationMode,
								sendOnFinish: settings.sendOnFinish ?? false,
								openaiModel: settings.openai.model,
								manual: settings.gemini.activityDetection === "manual",
							},
					),
				output: () => output,
				start: async (request) => {
					channel.start(request);
					return null;
				},
				input: async (value) => {
					channel.input(value);
					return null;
				},
				stop: async () => {
					await channel.close();
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(VoiceChannel) },
	);
});
