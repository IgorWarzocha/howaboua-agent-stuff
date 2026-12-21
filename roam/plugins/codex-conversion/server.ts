// Server facet of howaboua.pcc: persists PCC settings.

import {
	str,
	bool,
	defineFacet,
	int,
	map,
	obj,
	oneOf,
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
	viewImageFallback: boolean;
	imageDescriptionModel: string;
	toolDetails: "minimal" | "compact" | "preview";
	toolRenaming: boolean;
	compactGuidelines: boolean;
	autoReasoning: boolean;
	timeReminderMinutes: number;
	modelScope: ModelScopeMode;
	modelOverrides: Record<string, boolean>;
	executionMode: ExecutionMode;
	allowShell: boolean;
};

const EMPTY_SETTINGS: StoredSettings = {
	viewImageFallback: false,
	imageDescriptionModel: "",
	toolDetails: "compact",
	toolRenaming: true,
	compactGuidelines: false,
	autoReasoning: false,
	timeReminderMinutes: 0,
	modelScope: "all",
	modelOverrides: {},
	executionMode: "psychoscript-code",
	allowShell: true,
};

const SettingsValue = pccPlugin.thingValue<
	typeof PccSettingsKind,
	StoredSettings
>(PccSettingsKind, "config", {
	version: 4,
	schema: obj({
		viewImageFallback: bool(),
		imageDescriptionModel: str(),
		toolDetails: oneOf("minimal", "compact", "preview"),
		toolRenaming: bool(),
		compactGuidelines: bool(),
		autoReasoning: bool(),
		timeReminderMinutes: int({ min: 0, max: 1440 }),
		modelScope: oneOf(...MODEL_SCOPE_MODES),
		modelOverrides: map(bool()),
		executionMode: oneOf(...EXECUTION_MODES),
		allowShell: bool(),
	}),
	empty: EMPTY_SETTINGS,
	migrate: (old, from) => {
		if ((from === 2 || from === 3) && typeof old === "object" && old !== null) {
			const {
				compactGuidelines,
				autoReasoning,
				timeReminderMinutes,
				modelScope,
				modelOverrides,
				executionMode,
				allowShell,
			} = old as StoredSettings;
			return {
				...EMPTY_SETTINGS,
				compactGuidelines,
				autoReasoning,
				timeReminderMinutes,
				modelScope,
				modelOverrides,
				executionMode,
				allowShell,
			};
		}
		if (from === 1 && typeof old === "object" && old !== null) {
			const v1 = old as Partial<StoredSettings>;
			return {
				...EMPTY_SETTINGS,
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
				viewImageFallback: () =>
					self.derive([settings.value], ([s]) => s.viewImageFallback),
				setViewImageFallback: async ({ value }, ctx) => {
					await settings.update((draft) => {
						draft.viewImageFallback = value;
						return draft;
					}, ctx);
					return value;
				},
				imageDescriptionModel: () =>
					self.derive([settings.value], ([s]) => s.imageDescriptionModel),
				setImageDescriptionModel: async ({ value }, ctx) => {
					value = value.trim();
					if (value && !normalizeModelOverrideKey(value))
						throw new Error("Expected provider/modelId");
					await settings.update((draft) => {
						draft.imageDescriptionModel = value;
						return draft;
					}, ctx);
					return value;
				},
				toolDetails: () =>
					self.derive([settings.value], ([s]) => s.toolDetails),
				setToolDetails: async ({ value }, ctx) => {
					await settings.update((draft) => {
						draft.toolDetails = value;
						return draft;
					}, ctx);
					return value;
				},
				toolRenaming: () =>
					self.derive([settings.value], ([s]) => s.toolRenaming),
				setToolRenaming: async ({ value }, ctx) => {
					await settings.update((draft) => {
						draft.toolRenaming = value;
						return draft;
					}, ctx);
					return value;
				},
				compactGuidelines: () =>
					self.derive([settings.value], ([s]) => s.compactGuidelines),
				autoReasoning: () =>
					self.derive([settings.value], ([s]) => s.autoReasoning),
				timeReminderMinutes: () =>
					self.derive([settings.value], ([s]) => s.timeReminderMinutes),
				modelScope: () => self.derive([settings.value], ([s]) => s.modelScope),
				modelOverrides: () =>
					self.derive([settings.value], ([s]) => s.modelOverrides),
				executionMode: () =>
					self.derive([settings.value], ([s]) => s.executionMode),
				allowShell: () => self.derive([settings.value], ([s]) => s.allowShell),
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
			};
		},
	});
});
