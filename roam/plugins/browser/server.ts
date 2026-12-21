// Server facet of howaboua.browser: persists `BrowserSettingsKind` configuration.

import {
	bool,
	defineFacet,
	int,
	obj,
	opt,
	str,
	forbidden,
	callerKeyOf,
} from "@earendil-works/pi-roam/v1";
import {
	thingServer,
	givesTo,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { machineAccess } from "@earendil-works/pi-roam/v1/server/environments";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	BrowserSettingsKind,
	BrowserAccess,
	DEFAULT_CDP_URL,
	DEFAULT_SCREENCAST_FPS,
	DEFAULT_TIMEOUT_MS,
} from "./contract.ts";
import { browserPlugin } from "./plugin.ts";

const SettingsValue = browserPlugin.thingValue(BrowserSettingsKind, "config", {
	version: 1,
	schema: obj({
		enabled: bool(),
		cdpUrl: str(),
		launchCommand: opt(str()),
		profileDirectory: opt(str()),
		headless: opt(bool()),
		timeoutMs: opt(int({ min: 1000, max: 120_000 })),
		screencastFps: int({ min: 1, max: 10 }),
	}),
	empty: {
		enabled: true,
		cdpUrl: DEFAULT_CDP_URL,
		launchCommand: "",
		profileDirectory: "",
		headless: false,
		timeoutMs: DEFAULT_TIMEOUT_MS,
		screencastFps: DEFAULT_SCREENCAST_FPS,
	},
});

export default defineFacet((host, _self) => {
	host.serve(BrowserAccess, ({ session, person }, principal, self) => {
		if (principal.kind !== "worker" || principal.session !== session)
			throw forbidden("Browser access belongs to the session worker");
		const caller = { kind: "person" as const, person };
		const { answer } = self.get(SessionAccess, {
			session,
			callerKey: callerKeyOf(caller),
		});
		const people = givesTo(self, session, caller);
		const agents = givesTo(self, session, { kind: "agent", session });
		return {
			access: self.derive(
				[answer, people, agents],
				([sessionGrant, personal, agent]) => {
					if (!sessionGrant?.ticks.includes("read")) return [];
					return Object.entries(personal).flatMap(([machine, user]) => {
						const work = Object.hasOwn(agent, machine)
							? agent[machine]
							: undefined;
						if (
							user.implements !== Machine.name ||
							work?.implements !== Machine.name ||
							!work.ticks.includes("work")
						)
							return [];
						const grant = machineAccess(caller, user);
						if (grant === "none") return [];
						return [
							{
								machine,
								grant:
									grant === "use" && !sessionGrant.ticks.includes("send")
										? ("read" as const)
										: grant,
							},
						];
					});
				},
			),
		};
	});
	thingServer(host, BrowserSettingsKind, {
		values: [SettingsValue],
		making: async ({ thing }, ctx) => {
			await SettingsValue.start(
				thing,
				{
					enabled: true,
					cdpUrl: DEFAULT_CDP_URL,
					launchCommand: "",
					profileDirectory: "",
					headless: false,
					timeoutMs: DEFAULT_TIMEOUT_MS,
					screencastFps: DEFAULT_SCREENCAST_FPS,
				},
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				enabled: () => self.derive([settings.value], ([s]) => s.enabled),
				cdpUrl: () => self.derive([settings.value], ([s]) => s.cdpUrl),
				launchCommand: () =>
					self.derive([settings.value], ([s]) => s.launchCommand ?? ""),
				profileDirectory: () =>
					self.derive([settings.value], ([s]) => s.profileDirectory ?? ""),
				headless: () =>
					self.derive([settings.value], ([s]) => s.headless ?? false),
				timeoutMs: () =>
					self.derive(
						[settings.value],
						([s]) => s.timeoutMs ?? DEFAULT_TIMEOUT_MS,
					),
				screencastFps: () =>
					self.derive([settings.value], ([s]) => s.screencastFps),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setConfig: async (input, ctx) => {
					const clean =
						input.cdpUrl.trim().replace(/\/+$/, "") || DEFAULT_CDP_URL;
					let saved = {
						cdpUrl: clean,
						screencastFps: input.screencastFps,
						launchCommand: "",
						profileDirectory: "",
						headless: false,
						timeoutMs: DEFAULT_TIMEOUT_MS,
					};
					await settings.update((draft) => {
						draft.cdpUrl = clean;
						draft.screencastFps = input.screencastFps;
						if (input.launchCommand !== undefined)
							draft.launchCommand = input.launchCommand.trim();
						if (input.profileDirectory !== undefined)
							draft.profileDirectory = input.profileDirectory.trim();
						if (input.headless !== undefined) draft.headless = input.headless;
						if (input.timeoutMs !== undefined)
							draft.timeoutMs = input.timeoutMs;
						saved = {
							cdpUrl: draft.cdpUrl,
							screencastFps: draft.screencastFps,
							launchCommand: draft.launchCommand ?? "",
							profileDirectory: draft.profileDirectory ?? "",
							headless: draft.headless ?? false,
							timeoutMs: draft.timeoutMs ?? DEFAULT_TIMEOUT_MS,
						};
						return draft;
					}, ctx);
					return saved;
				},
			};
		},
	});
});
