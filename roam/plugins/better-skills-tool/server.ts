// Server facet of howaboua.skills: persists `SkillsSettingsKind` configuration.

import { bool, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import {
	DEFAULT_SKILLS_CONFIG,
	ShowSkillsInSidebar,
	SkillsSettingsKind,
} from "./contract.ts";
import { skillsPlugin } from "./plugin.ts";
import { serveDiskSkills } from "./disk/server.ts";
import { serveBundledSkill } from "./skills/bundled.ts";
import { serveSkills } from "./skills/server.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SkillsConfigSchema = obj({
	enabled: bool(),
	globalRoot: str(),
	sessionRoot: str(),
	includeProjectSkills: bool(),
	excludeUserAgentsSkills: bool(),
	legacyDiscovery: bool(),
});

const SettingsValue = skillsPlugin.thingValue(SkillsSettingsKind, "config", {
	version: 3,
	migrate(old, from) {
		if (
			(from !== 1 && from !== 2) ||
			!old ||
			typeof old !== "object" ||
			Array.isArray(old)
		)
			throw new Error("Invalid settings migration");
		return {
			legacyDiscovery: true,
			enabled: old["enabled"] !== false,
			globalRoot:
				typeof old["globalRoot"] === "string" ? old["globalRoot"] : "",
			sessionRoot:
				typeof old["sessionRoot"] === "string" ? old["sessionRoot"] : "",
			includeProjectSkills: old["includeProjectSkills"] !== false,
			excludeUserAgentsSkills: old["excludeUserAgentsSkills"] !== false,
		};
	},
	schema: SkillsConfigSchema,
	// An old untouched thing may have no persisted diff. Only making or reset opts into new roots.
	empty: {
		...DEFAULT_SKILLS_CONFIG,
		legacyDiscovery: true,
		excludeUserAgentsSkills: true,
	},
});

function cleanPath(value: string): string {
	const trimmed = value.trim();
	if (trimmed.includes("\0"))
		throw new Error("Skill root path must not contain NUL bytes");
	return trimmed;
}

export default defineFacet((host, self) => {
	self.contribute(Preferences, [ShowSkillsInSidebar]);
	serveSkills(host);
	serveBundledSkill(host);
	serveDiskSkills(host);
	thingServer(host, SkillsSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			await SettingsValue.start(
				made.thing,
				await inheritedSettings(
					SkillsSettingsKind,
					made,
					DEFAULT_SKILLS_CONFIG,
					ctx,
				),
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				// There was a switch once. Turning the plugin off, or disabling it at a place, does the same.
				enabled: () => self.derive([settings.value], () => true),
				globalRoot: () => self.derive([settings.value], ([s]) => s.globalRoot),
				sessionRoot: () =>
					self.derive([settings.value], ([s]) => s.sessionRoot),
				includeProjectSkills: () =>
					self.derive([settings.value], ([s]) => s.includeProjectSkills),
				excludeUserAgentsSkills: () =>
					self.derive([settings.value], ([s]) => s.excludeUserAgentsSkills),
				legacyDiscovery: () =>
					self.derive([settings.value], ([s]) => s.legacyDiscovery),
				resetSources: async (_, ctx) => {
					await settings.update(
						({ enabled }) => ({ ...DEFAULT_SKILLS_CONFIG, enabled }),
						ctx,
					);
					return null;
				},
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setIncludeProjectSkills: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.includeProjectSkills = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setExcludeUserAgentsSkills: async ({ excluded }, ctx) => {
					await settings.update((draft) => {
						draft.excludeUserAgentsSkills = excluded;
						return draft;
					}, ctx);
					return excluded;
				},
				setPaths: async ({ globalRoot, sessionRoot }, ctx) => {
					const next = {
						globalRoot: cleanPath(globalRoot),
						sessionRoot: cleanPath(sessionRoot),
					};
					await settings.update((draft) => {
						draft.globalRoot = next.globalRoot;
						draft.sessionRoot = next.sessionRoot;
						return draft;
					}, ctx);
					return next;
				},
			};
		},
	});
});
