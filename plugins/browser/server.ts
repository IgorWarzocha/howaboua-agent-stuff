// Server facet of howaboua.browser: persists `BrowserSettingsKind` configuration.

import {
	defineFacet,
	obj,
	forbidden,
	callerKeyOf,
} from "@earendil-works/pi-roam/v1";
import {
	thingServer,
	givesTo,
	serveRequestTypes,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { machineAccess } from "@earendil-works/pi-roam/v1/server/environments";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	BrowserInputRequest,
	BrowserSettingsKind,
	BrowserAccess,
	BROWSER_SETTINGS,
	DEFAULT_CDP_URL,
} from "./contract.ts";
import { browserPlugin } from "./plugin.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const DEFAULTS = {
	enabled: true,
	allowUser: true,
	cdpUrl: DEFAULT_CDP_URL,
	launchCommand: "",
	profileDirectory: "",
};
const SettingsValue = browserPlugin.thingValue(BrowserSettingsKind, "config", {
	version: 2,
	schema: obj(BROWSER_SETTINGS),
	empty: DEFAULTS,
	migrate(old) {
		const saved = old as Partial<typeof DEFAULTS>;
		return {
			enabled: saved.enabled ?? true,
			allowUser: true,
			cdpUrl: saved.cdpUrl || DEFAULT_CDP_URL,
			launchCommand: saved.launchCommand ?? "",
			profileDirectory: saved.profileDirectory ?? "",
		};
	},
});

export default defineFacet((host, self) => {
	serveRequestTypes(self, [BrowserInputRequest]);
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
		making: async (made, ctx) => {
			const base = await inheritedSettings(
				BrowserSettingsKind,
				made,
				DEFAULTS,
				ctx,
			);
			const url = made.input.cdpUrl?.trim().replace(/\/+$/, "");
			await SettingsValue.start(
				made.thing,
				{
					enabled: made.input.enabled ?? base.enabled,
					allowUser: made.input.allowUser ?? base.allowUser,
					cdpUrl: url === undefined ? base.cdpUrl : url || DEFAULT_CDP_URL,
					launchCommand: made.input.launchCommand?.trim() ?? base.launchCommand,
					profileDirectory:
						made.input.profileDirectory?.trim() ?? base.profileDirectory,
				},
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			const read = <K extends keyof typeof DEFAULTS>(key: K) =>
				self.derive([settings.value], ([value]) => value[key]);
			return {
				enabled: () => read("enabled"),
				allowUser: () => read("allowUser"),
				cdpUrl: () => read("cdpUrl"),
				launchCommand: () => read("launchCommand"),
				profileDirectory: () => read("profileDirectory"),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((value) => ({ ...value, enabled }), ctx);
					return enabled;
				},
				setConfig: async (change, ctx) => {
					const url = change.cdpUrl?.trim().replace(/\/+$/, "");
					await settings.update(
						(value) => ({
							...value,
							allowUser: change.allowUser ?? value.allowUser,
							cdpUrl: url === undefined ? value.cdpUrl : url || DEFAULT_CDP_URL,
							launchCommand:
								change.launchCommand?.trim() ?? value.launchCommand,
							profileDirectory:
								change.profileDirectory?.trim() ?? value.profileDirectory,
						}),
						ctx,
					);
					return null;
				},
			};
		},
	});
});
