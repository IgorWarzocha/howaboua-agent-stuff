import {
	allow,
	constant,
	type contribute,
	deny,
	forbidden,
	type IdOf,
	type KindName,
	nullable,
	obj,
	PersonId,
	Pi,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ModelProvider,
	ProviderId,
} from "@earendil-works/pi-roam/v1/providers";
import {
	givesTo,
	ServerRuntime,
	thingAs,
	ThingKinds,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { voiceReadiness } from "./auth.ts";
import { DraftSettings, VoiceSettingsKind } from "./contract.ts";
import { voicePlugin } from "./plugin.ts";
import type { SettingsStore } from "./server.ts";

const approval = nullable(
	obj({ workspace: WorkspaceId, provider: ProviderId, approvedBy: PersonId }),
);
export const draftApproval = voicePlugin.thingValue(
	VoiceSettingsKind,
	"draft-approval",
	{ version: 1, schema: approval, empty: null },
);
export const DraftConsent = voicePlugin.local("draft-consent", {
	version: 1,
	params: { thing: ThingId },
	members: { approval },
});
export type DraftHost = Parameters<typeof contribute>[0];
type Answers = ReturnType<typeof givesTo>["value"];
export const unavailable = deny("Draft dictation unavailable.");
export function draftSettings(
	workspace: WorkspaceId,
	thing: ThingId,
	kind: string | null,
	answers: Answers,
	inherited = false,
) {
	const voice = answers[thing];
	return (
		(kind === Pi.name || kind === Project.name) &&
		voice?.kind === VoiceSettingsKind.name &&
		(voice.depth === 0 ||
			(inherited &&
				!Object.values(answers).some(
					(row) =>
						row.kind === VoiceSettingsKind.name && row.depth < voice.depth,
				))) &&
		voice.ticks.includes("configure") &&
		answers[workspace]?.ticks.includes("rename")
	);
}
export function managesGlobal(provider: ThingId, answers: Answers) {
	const row = answers[provider];
	return (
		row?.depth === 0 &&
		row.implements === ModelProvider.name &&
		row.ticks.includes("manage")
	);
}
// Feed registers this kind with its human API. Its tool switches apply to
// agents, not people. Human posting requires sign-in and workspace read;
// draftSettings already requires the stronger editor access.
export function feedInstalled(kinds: ReadonlyMap<KindName, unknown>) {
	return kinds.has("howaboua.feed.tools" as KindName);
}
export function mayShare(
	workspace: WorkspaceId,
	provider: ThingId,
	answers: Answers,
) {
	const row = answers[provider];
	return (
		answers[workspace]?.ticks.includes("share") &&
		row?.implements === ModelProvider.name &&
		row.ticks.includes("manage")
	);
}
export function serveDraftPolicy(host: DraftHost, settings: SettingsStore) {
	host.serve(DraftConsent, ({ thing }, self) => ({
		approval: draftApproval.at(self, thing as IdOf<typeof VoiceSettingsKind>)
			.value,
	}));
	host.serve(
		DraftSettings,
		(
			{ workspace, thing, personal: own, destination, destinationThing },
			_principal,
			{ person },
			self,
		) => {
			const runtime = self.registry(ServerRuntime);
			const feed = self.derive([self.registry(ThingKinds)], ([kinds]) =>
				feedInstalled(kinds),
			);
			const asProvider = thingAs(self, ModelProvider);
			const id = thing as IdOf<typeof VoiceSettingsKind>;
			const saved = draftApproval.at(self, id);
			const config = settings.at(
				self,
				destinationThing as IdOf<typeof VoiceSettingsKind>,
			).value;
			const personal = givesTo(self, workspace, { kind: "person", person });
			const local = givesTo(self, destination, { kind: "person", person });
			const candidates = self.derive(
				[personal, config, feed, local],
				([answers, voice, installed, access]) => ({
					voice,
					providers: Object.entries(answers).flatMap(([key, row]) =>
						(
							own
								? managesGlobal(key as ThingId, answers) &&
									access[key]?.ticks.includes("read") &&
									access[key]?.ticks.includes("manage")
								: installed && mayShare(workspace, key as ThingId, answers)
						)
							? [{ provider: key as ProviderId, name: row.name }]
							: [],
					),
				}),
			);
			const ready = self.writable<ProviderId[]>([]);
			function eligible(
				provider: ProviderId,
				ctx: Parameters<typeof saved.update>[1],
			) {
				return runtime.value.host.root(async (root) => {
					const ref = await asProvider(
						{ workspace: destination, thing: provider },
						root,
					);
					return voiceReadiness(
						[{ thing: provider, ref, granted: ref.granted }],
						config.value,
						"dictation",
					).ready;
				}, ctx);
			}
			self.on(candidates, async ({ value }, ctx) => {
				const choices = [];
				for (const item of value.providers) {
					if (await eligible(item.provider, ctx).catch(() => false))
						choices.push(item.provider);
				}
				if (!ctx.abortSignal?.aborted) ready.set(choices);
			});
			return {
				selected: self.derive([saved.value], ([value]) =>
					!own && value?.workspace === workspace ? value.provider : null,
				),
				// Drop revoked names immediately, even during another readiness check.
				options: self.derive([candidates, ready], ([{ providers }, ids]) =>
					providers.filter(({ provider }) => ids.includes(provider)),
				),
				share: async (provider, ctx) => {
					if (own)
						throw forbidden("Personal preferences cannot grant shared access.");
					if (provider === null) return saved.update(() => null, ctx);
					if (
						!feed.value ||
						!mayShare(workspace, provider, personal.value) ||
						!(await eligible(provider as ProviderId, ctx))
					)
						throw forbidden("Provider unavailable.");
					return saved.update(() => {
						if (!feed.value || !mayShare(workspace, provider, personal.value))
							throw forbidden("Provider unavailable.");
						return {
							workspace,
							provider: provider as ProviderId,
							approvedBy: person,
						};
					}, ctx);
				},
			};
		},
		{
			admit: (
				{ workspace, thing, personal: own, destination, destinationThing },
				principal,
				self,
			) => {
				if (principal.kind !== "person") return constant(unavailable);
				if (!own && (destination !== workspace || destinationThing !== thing))
					return constant(unavailable);
				const personal = givesTo(self, workspace, {
					kind: "person",
					person: principal.person,
				});
				const kind = self.get(WorkspaceKindOf, { workspace }).kind;
				const local = givesTo(self, destination, {
					kind: "person",
					person: principal.person,
				});
				const localKind = self.get(WorkspaceKindOf, {
					workspace: destination,
				}).kind;
				return self.derive(
					[personal, kind, local, localKind],
					([answers, place, access, scope]) =>
						draftSettings(destination, destinationThing, scope, access, true) &&
						draftSettings(workspace, thing, place, answers) &&
						(own
							? place === Pi.name
							: answers[workspace]?.ticks.includes("share"))
							? allow({ person: principal.person })
							: unavailable,
				);
			},
		},
	);
}
