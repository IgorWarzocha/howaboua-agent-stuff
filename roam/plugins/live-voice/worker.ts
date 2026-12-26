import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	forbidden,
	type SessionId,
	until,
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
	type InterfaceHeld,
	type OpenHarness,
	againWhen,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeVoice } from "./auth.ts";
import { voiceChannel } from "./channel.ts";
import {
	VoiceSettingsKind,
	VoiceChannel,
	type VoiceEvent,
} from "./contract.ts";
import { spokenPrompts, VoicePrompts } from "./ask-prompts.ts";
import { callRecord, type SpokenTasks, taskDelivery } from "./conversation.ts";
import { voicePlugin } from "./plugin.ts";
import { alternateVoice, type VoiceSettings } from "./settings.ts";
import { PccToolPresentation } from "./shared/tool-presentation.ts";
import {
	toolbox,
	type VoiceTool,
	voiceToolProblem,
	VoiceTools,
} from "./tools.ts";
import { DEFAULT_NATIVE_AUDIO_SECTION } from "./shared/settings.ts";
import {
	hearsRecordings,
	recordingExpander,
	Recordings,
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
import { recordClip, start as dictation } from "./dictation.ts";
const adapters = { openai, grok, gemini, dictation };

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
			description: "Voice calls: pass the caller to another agent.",
			tools: [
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
	const prompts = spokenPrompts();
	contribute(host, voicePlugin.id("ask-prompts"), (part) => {
		part.contribute(VoicePrompts, prompts.report);
	});
	host.serve(VoicePersonas, {
		compose: (table) => () => {
			for (const { value } of table) {
				const persona = value();
				if (persona) return persona;
			}
			return undefined;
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
	let folder = () => "";
	let openHarness: () => OpenHarness | undefined = () => undefined;
	async function hears(target: Conversation | undefined, ctx: Context) {
		const model = target && (await target.agent(ctx)).model;
		return (
			!!model &&
			hearsRecordings(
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
		part.contribute(Recordings, recordings.read);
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
							live: await recordClip(transport, recordings.save),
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
