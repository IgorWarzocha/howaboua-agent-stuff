// Public contract of howaboua.pcc: settings kind controlling `apply_patch`, `view_media`,
// Psychoscript Code/Notebook execution, auto reasoning, static runtime guidelines, model scope,
// and periodic time reminders.

import {
	admin,
	bool,
	editor,
	type IdOf,
	int,
	map,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { EXECUTION_MODES, MODEL_SCOPE_MODES } from "./model-scope.ts";
import { pccPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

const ExecutionModeSchema = oneOf(...EXECUTION_MODES);
const ModelScopeSchema = oneOf(...MODEL_SCOPE_MODES);
const ModelOverridesSchema = map(bool());

/** PCC settings thing kind (`howaboua.pcc.settings`), overridable per workspace/session. */
export const PccSettingsKind = pccPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		applyPatch: bool(),
		guidelines: bool(),
		compactGuidelines: bool(),
		autoReasoning: bool(),
		timeReminderMinutes: int({ min: 0, max: 1440 }),
		modelScope: ModelScopeSchema,
		modelOverrides: ModelOverridesSchema,
		viewMedia: bool(),
		blockImages: bool(),
		ffmpegPath: str(),
		ffprobePath: str(),
		executionMode: ExecutionModeSchema,
		allowShell: bool(),
		yieldMs: int({ min: 1000, max: 300_000 }),
	},
	methods: {
		setApplyPatch: method(obj({ enabled: bool() }), bool()),
		setGuidelines: method(obj({ enabled: bool() }), bool()),
		setCompactGuidelines: method(obj({ enabled: bool() }), bool()),
		setAutoReasoning: method(obj({ enabled: bool() }), bool()),
		setTimeReminderMinutes: method(
			obj({ minutes: int({ min: 0, max: 1440 }) }),
			int({ min: 0, max: 1440 }),
		),
		setModelScope: method(obj({ scope: ModelScopeSchema }), ModelScopeSchema),
		setModelOverride: method(
			obj({ key: str(), enabled: nullable(bool()) }),
			ModelOverridesSchema,
		),
		setViewMedia: method(obj({ enabled: bool() }), bool()),
		setBlockImages: method(obj({ blocked: bool() }), bool()),
		setMediaBinaries: method(
			obj({ ffmpegPath: str({ max: 1024 }), ffprobePath: str({ max: 1024 }) }),
			nul(),
		),
		setExecutionMode: method(
			obj({ mode: ExecutionModeSchema }),
			ExecutionModeSchema,
		),
		setAllowShell: method(obj({ enabled: bool() }), bool()),
		setYieldMs: method(
			obj({ yieldMs: int({ min: 1000, max: 300_000 }) }),
			int({ min: 1000, max: 300_000 }),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"applyPatch",
				"guidelines",
				"compactGuidelines",
				"autoReasoning",
				"timeReminderMinutes",
				"modelScope",
				"modelOverrides",
				"viewMedia",
				"blockImages",
				"ffmpegPath",
				"ffprobePath",
				"executionMode",
				"allowShell",
				"yieldMs",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"applyPatch",
				"guidelines",
				"compactGuidelines",
				"autoReasoning",
				"timeReminderMinutes",
				"modelScope",
				"modelOverrides",
				"viewMedia",
				"blockImages",
				"ffmpegPath",
				"ffprobePath",
				"executionMode",
				"allowShell",
				"yieldMs",
				"setApplyPatch",
				"setGuidelines",
				"setCompactGuidelines",
				"setAutoReasoning",
				"setTimeReminderMinutes",
				"setModelScope",
				"setModelOverride",
				"setViewMedia",
				"setBlockImages",
				"setMediaBinaries",
				"setExecutionMode",
				"setAllowShell",
				"setYieldMs",
			],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "PCC", input: {} },
});

/** A PCC settings thing's id. */
export type PccSettingsId = IdOf<typeof PccSettingsKind>;

/** A PCC settings thing's id schema. */
export const PccSettingsId = str<PccSettingsId>();
