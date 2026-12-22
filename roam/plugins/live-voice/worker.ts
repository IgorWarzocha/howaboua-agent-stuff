import {
	BACKGROUND_CONTEXT,
	defineFacet,
	forbidden,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	ModelProvider,
	SessionModels,
} from "@earendil-works/pi-roam/v1/providers";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import {
	type InterfaceHeld,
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
import { callNotice, taskDelivery } from "./conversation.ts";
import type { VoiceSettings } from "./settings.ts";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { summarizeVoiceContext } from "./summary.ts";
import { promptInstructions, voicePrompt } from "./prompt.ts";
import { followVoiceProgress } from "./progress.ts";

import { start as openai } from "./openai.ts";
import { start as grok } from "./grok.ts";
import { start as gemini } from "./gemini.ts";
import { start as dictation } from "./dictation.ts";
const adapters = { openai, grok, gemini, dictation };

export default defineFacet((host, self) => {
	let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
	thingHarness(self, ModelProvider, (held) => {
		providers = held;
		return {};
	});
	let currentSettings: VoiceSettings | null = null;
	const listeners = new Set<() => void>();
	function publish(settings: VoiceSettings | null) {
		currentSettings = settings;
		for (const sync of listeners) sync();
	}
	thingHarness(self, VoiceSettingsKind, (things) => {
		const nearest = things.at(-1);
		const use = nearest && withTicks(nearest.ref, "use");
		if (!use) return {};
		const value = use.settings.value;
		const observe = againWhen([use.settings], JSON.stringify);
		return {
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
	const callers = new Set<string>();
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
			const output = obj.events<VoiceEvent>();
			const channel = voiceChannel(
				(event) => output.emit(event),
				async (request, transport, active) => {
					if (principal?.kind !== "person")
						throw forbidden("Only people can start Live Voice.");
					if (callers.has(principal.person))
						throw new Error(
							"Stop Live Voice in the other tab or conversation first.",
						);
					callers.add(principal.person);
					const { signal } = transport;
					signal.addEventListener(
						"abort",
						() => callers.delete(principal.person),
						{ once: true },
					);
					const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
					const settings = currentSettings;
					if (!settings) throw forbidden("Live Voice settings unavailable.");
					const { mode, offer } = request;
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
					const currentProvider = (await target.agent(ctx)).model?.provider;
					const auth = await authorizeVoice(
						providers,
						ctx,
						settings,
						mode,
						session,
						currentProvider,
					);
					let context = "";
					if (mode === "call" && settings.context.model !== "off") {
						transport.emit({
							type: "notice",
							message: "Summarising conversation",
						});
						context = await summarizeVoiceContext({
							models,
							providers,
							code: code.value,
							target,
							settings,
							ctx,
							signal,
						});
						transport.emit({ type: "notice", message: "Connecting" });
						const stop = await followVoiceProgress(
							target,
							ctx,
							active,
							settings.context.forwardReasoningSummaries ?? true,
						);
						if (signal.aborted) stop();
						else signal.addEventListener("abort", stop, { once: true });
					}
					const start =
						adapters[mode === "dictation" ? mode : settings.provider];
					signal.throwIfAborted();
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
						instructions:
							mode === "call"
								? promptInstructions(voicePrompt(settings).text)
								: "",
						delegate: taskDelivery(
							open,
							conversation,
							{
								kind: "person",
								person: principal.person,
								name: principal.name,
							},
							ctx,
							active,
							(pending) => transport.emit({ type: "tasks", pending }),
						),
					});
					return mode === "call"
						? {
								live,
								notice: (state) =>
									callNotice(target, principal.person, principal.name, state),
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
