// Server facet of howaboua.pcc: persists `PccSettingsKind` configuration (v2 with v1 migration).

import {
	bool,
	defineFacet,
	int,
	map,
	obj,
	oneOf,
	str,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { PccSettingsKind } from "./contract.ts";
import {
	EXECUTION_MODES,
	type ExecutionMode,
	MODEL_SCOPE_MODES,
	type ModelScopeMode,
	normalizeModelOverrideKey,
} from "./model-scope.ts";
import { pccPlugin } from "./plugin.ts";
import { serveNotebooks } from "./notebook-named-server.ts";
import { serveTerminals } from "./shell/terminal-server.ts";

type StoredSettings = {
	applyPatch: boolean;
	guidelines: boolean;
	compactGuidelines: boolean;
	autoReasoning: boolean;
	timeReminderMinutes: number;
	modelScope: ModelScopeMode;
	modelOverrides: Record<string, boolean>;
	viewMedia: boolean;
	blockImages: boolean;
	ffmpegPath: string;
	ffprobePath: string;
	executionMode: ExecutionMode;
	allowShell: boolean;
	yieldMs: number;
};

const EMPTY_SETTINGS: StoredSettings = {
	applyPatch: true,
	guidelines: true,
	compactGuidelines: false,
	autoReasoning: false,
	timeReminderMinutes: 0,
	modelScope: "all",
	modelOverrides: {},
	viewMedia: true,
	blockImages: false,
	ffmpegPath: "",
	ffprobePath: "",
	executionMode: "psychoscript-code",
	allowShell: true,
	yieldMs: 10_000,
};

const SettingsValue = pccPlugin.thingValue<
	typeof PccSettingsKind,
	StoredSettings
>(PccSettingsKind, "config", {
	version: 2,
	schema: obj({
		applyPatch: bool(),
		guidelines: bool(),
		compactGuidelines: bool(),
		autoReasoning: bool(),
		timeReminderMinutes: int({ min: 0, max: 1440 }),
		modelScope: oneOf(...MODEL_SCOPE_MODES),
		modelOverrides: map(bool()),
		viewMedia: bool(),
		blockImages: bool(),
		ffmpegPath: str(),
		ffprobePath: str(),
		executionMode: oneOf(...EXECUTION_MODES),
		allowShell: bool(),
		yieldMs: int({ min: 1000, max: 300_000 }),
	}),
	empty: EMPTY_SETTINGS,
	migrate: (old, from) => {
		if (from === 1 && typeof old === "object" && old !== null) {
			const v1 = old as Partial<StoredSettings>;
			return {
				...EMPTY_SETTINGS,
				applyPatch:
					typeof v1.applyPatch === "boolean"
						? v1.applyPatch
						: EMPTY_SETTINGS.applyPatch,
				guidelines:
					typeof v1.guidelines === "boolean"
						? v1.guidelines
						: EMPTY_SETTINGS.guidelines,
				compactGuidelines:
					typeof v1.compactGuidelines === "boolean"
						? v1.compactGuidelines
						: EMPTY_SETTINGS.compactGuidelines,
				timeReminderMinutes:
					typeof v1.timeReminderMinutes === "number"
						? Math.max(0, Math.min(1440, Math.trunc(v1.timeReminderMinutes)))
						: EMPTY_SETTINGS.timeReminderMinutes,
				modelOverrides: {},
			};
		}
		return { ...EMPTY_SETTINGS, modelOverrides: {} };
	},
});

export default defineFacet((host, _self) => {
	serveTerminals(host);
	serveNotebooks(host);
	thingServer(host, PccSettingsKind, {
		values: [SettingsValue],
		making: async ({ thing }, ctx) => {
			await SettingsValue.start(
				thing,
				{ ...EMPTY_SETTINGS, modelOverrides: {} },
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				applyPatch: () => self.derive([settings.value], ([s]) => s.applyPatch),
				guidelines: () => self.derive([settings.value], ([s]) => s.guidelines),
				compactGuidelines: () =>
					self.derive([settings.value], ([s]) => s.compactGuidelines),
				autoReasoning: () =>
					self.derive([settings.value], ([s]) => s.autoReasoning),
				timeReminderMinutes: () =>
					self.derive([settings.value], ([s]) => s.timeReminderMinutes),
				modelScope: () => self.derive([settings.value], ([s]) => s.modelScope),
				modelOverrides: () =>
					self.derive([settings.value], ([s]) => s.modelOverrides),
				viewMedia: () => self.derive([settings.value], ([s]) => s.viewMedia),
				blockImages: () =>
					self.derive([settings.value], ([s]) => s.blockImages),
				ffmpegPath: () => self.derive([settings.value], ([s]) => s.ffmpegPath),
				ffprobePath: () =>
					self.derive([settings.value], ([s]) => s.ffprobePath),
				executionMode: () =>
					self.derive([settings.value], ([s]) => s.executionMode),
				allowShell: () => self.derive([settings.value], ([s]) => s.allowShell),
				yieldMs: () => self.derive([settings.value], ([s]) => s.yieldMs),
				setApplyPatch: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.applyPatch = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setGuidelines: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.guidelines = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setCompactGuidelines: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.compactGuidelines = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setAutoReasoning: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.autoReasoning = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setTimeReminderMinutes: async ({ minutes }, ctx) => {
					await settings.update((draft) => {
						draft.timeReminderMinutes = minutes;
						return draft;
					}, ctx);
					return minutes;
				},
				setModelScope: async ({ scope }, ctx) => {
					await settings.update((draft) => {
						draft.modelScope = scope;
						return draft;
					}, ctx);
					return scope;
				},
				setModelOverride: async ({ key, enabled }, ctx) => {
					const normalized = normalizeModelOverrideKey(key);
					if (!normalized) {
						throw new Error(
							"Model override must use provider/modelId format without spaces.",
						);
					}
					let next: Record<string, boolean> = {};
					await settings.update((draft) => {
						if (enabled === null) {
							delete draft.modelOverrides[normalized];
						} else {
							draft.modelOverrides[normalized] = enabled;
						}
						next = { ...draft.modelOverrides };
						return draft;
					}, ctx);
					return next;
				},
				setViewMedia: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.viewMedia = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setBlockImages: async ({ blocked }, ctx) => {
					await settings.update((draft) => {
						draft.blockImages = blocked;
						return draft;
					}, ctx);
					return blocked;
				},
				setMediaBinaries: async ({ ffmpegPath, ffprobePath }, ctx) => {
					await settings.update((draft) => {
						draft.ffmpegPath = ffmpegPath.trim();
						draft.ffprobePath = ffprobePath.trim();
						return draft;
					}, ctx);
					return null;
				},
				setExecutionMode: async ({ mode }, ctx) => {
					await settings.update((draft) => {
						draft.executionMode = mode;
						return draft;
					}, ctx);
					return mode;
				},
				setAllowShell: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.allowShell = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setYieldMs: async ({ yieldMs }, ctx) => {
					await settings.update((draft) => {
						draft.yieldMs = yieldMs;
						return draft;
					}, ctx);
					return yieldMs;
				},
			};
		},
	});
});
