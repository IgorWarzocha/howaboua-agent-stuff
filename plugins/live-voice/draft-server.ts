import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import {
	allow,
	Pi,
	constant,
	type IdOf,
	forbidden,
	type PersonId,
	withAbortSignal,
	BACKGROUND_CONTEXT,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	ModelProvider,
	type ProviderId,
} from "@earendil-works/pi-roam/v1/providers";
import {
	givesTo,
	ServerRuntime,
	thingAs,
	ThingKinds,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { authorizeVoice, voiceReadiness, type HeldProvider } from "./auth.ts";
import { voiceChannel } from "./channel.ts";
import {
	DraftChannel,
	DraftProvider,
	VoiceSettingsKind,
	type VoiceEvent,
} from "./contract.ts";
import {
	DraftConsent,
	type DraftHost,
	draftSettings,
	feedInstalled,
	managesGlobal,
	mayShare,
	serveDraftPolicy,
	unavailable,
} from "./draft-policy.ts";
import { start } from "./dictation.ts";
import type { SettingsStore } from "./server.ts";

export function serveDraftDictation(host: DraftHost, settings: SettingsStore) {
	serveDraftPolicy(host, settings);
	const active = new Set<PersonId>();
	host.serve(
		DraftChannel,
		(
			{ workspace, thing, personal, providerHome },
			_principal,
			{ person, provider, approvedBy },
			self,
		) => {
			const asProvider = thingAs(self, ModelProvider);
			const config = settings.at(
				self,
				thing as IdOf<typeof VoiceSettingsKind>,
			).value;
			const preference = self.get(MyPreferences, {
				key: DraftProvider.name,
			}).current;
			const admin = givesTo(self, providerHome, {
				kind: "person",
				person: approvedBy,
			});
			const events = self.events<VoiceEvent>();
			const current = self.writable<HeldProvider | undefined>(undefined);
			const available = self.derive(
				[admin, config, current, preference, self.registry(ThingKinds)],
				([answers, voice, held, choice, kinds]) =>
					choice.version === DraftProvider.version &&
					choice.value === (personal || null) &&
					!!held &&
					(personal
						? managesGlobal(provider, answers)
						: feedInstalled(kinds) &&
							!!mayShare(workspace, provider, answers)) &&
					voiceReadiness([held], voice, "dictation").ready,
			);

			// Hold the exact approved provider as the server. No credential leaves this service.
			const runtime = self.registry(ServerRuntime);
			self.onLive(async (ctx) => {
				// Revocation aborts the routine inside Chord's grant update. Release server
				// holds after that commit, never re-enter its write from the abort listener.
				const lifetime = new AbortController();
				void untilAborted(ctx).then(() => lifetime.abort());
				await runtime.value.host.root(
					async (root) => {
						const id = provider as ProviderId;
						const ref = await asProvider({ workspace, thing: id }, root);
						const info = await ref.info.watch(root);
						const state = await ref.state.watch(root);
						const refresh = () => {
							if (ctx.abortSignal?.aborted) return;
							current.set(
								ref.state.value.kind === "live"
									? { thing: id, ref, granted: ref.granted }
									: undefined,
							);
						};
						refresh();
						info.start(async () => refresh());
						state.start(async () => refresh());
						try {
							await Promise.race([
								info.closed,
								state.closed,
								untilAborted(root),
							]);
						} finally {
							if (!ctx.abortSignal?.aborted) current.set(undefined);
						}
					},
					withAbortSignal(lifetime.signal, BACKGROUND_CONTEXT),
				);
			});
			function permitted() {
				const held = current.value;
				if (
					!held ||
					!available.value ||
					!voiceReadiness([held], config.value, "dictation").ready
				)
					throw forbidden("Draft dictation unavailable.");
				return held;
			}
			const channel = voiceChannel(
				(event) => events.emit(event),
				async (_request, transport) => {
					const held = permitted();
					if (active.has(person))
						throw new Error("Finish the other dictation first.");
					active.add(person);
					const { signal } = transport;
					signal.addEventListener("abort", () => active.delete(person), {
						once: true,
					});
					const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
					const voice = config.value;
					const auth = await authorizeVoice(
						[held],
						ctx,
						voice,
						"dictation",
						crypto.randomUUID(),
					);
					signal.throwIfAborted();
					permitted();
					const live = await start({
						...transport,
						settings: voice,
						auth,
						spent: () => {},
					});
					return { live };
				},
			);
			let started = false;
			// Replace the page's recorder on re-admission or a settings change, even
			// if it's still waiting for microphone permission and hasn't sent start.
			const captureKey = self.writable(crypto.randomUUID());
			self.on(config, async () => {
				captureKey.set(crypto.randomUUID());
				if (started) await channel.close();
			});
			self.on(available, async ({ value }) => {
				if (!value && started) await channel.close();
			});
			self.open(
				async () => {},
				() => {
					void channel.close();
				},
			);
			return {
				available: () => available,
				captureKey: () => self.derive([captureKey], ([key]) => key),
				output: () => events,
				start: async (request) => {
					if (request.mode !== "dictation" || request.offer || request.arrival)
						throw forbidden("Dictation only.");
					permitted();
					started = true;
					channel.start(request);
					return null;
				},
				input: async (value) => {
					if (
						value.type !== "ping" &&
						value.type !== "finish" &&
						value.type !== "audio"
					)
						throw forbidden("Dictation only.");
					permitted();
					channel.input(value);
					return null;
				},
				stop: async () => {
					await channel.close();
					return null;
				},
			};
		},
		{
			admit: (
				{ workspace, thing, personal: choice, providerHome, feed },
				principal,
				self,
			) => {
				if (principal.kind !== "person") return constant(unavailable);
				const personal = givesTo(self, workspace, {
					kind: "person",
					person: principal.person,
				});
				const kind = self.get(WorkspaceKindOf, { workspace }).kind;
				const home = self.get(WorkspaceKindOf, {
					workspace: providerHome,
				}).kind;
				const approval = self.get(DraftConsent, { thing }).approval;
				return self.derive(
					[personal, kind, approval, home],
					([answers, place, consent, root]) => {
						if (
							(choice ? root !== Pi.name : providerHome !== workspace) ||
							!draftSettings(workspace, thing, place, answers, choice !== "")
						)
							return unavailable;
						const grant =
							choice !== ""
								? { provider: choice, approvedBy: principal.person }
								: feed && consent?.workspace === workspace
									? consent
									: null;
						if (!grant) return unavailable;
						const { provider, approvedBy } = grant;
						const login = answers[provider];
						if (
							login?.implements !== ModelProvider.name ||
							!login.ticks.includes("read") ||
							(choice !== "" && !login.ticks.includes("manage"))
						)
							return unavailable;
						return allow({
							person: principal.person,
							provider,
							approvedBy,
							granted: ["send" as const],
						});
					},
				);
			},
		},
	);
}
