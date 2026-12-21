// Public settings and time reminder contract for howaboua.pcc.

import {
	admin,
	bool,
	editor,
	type IdOf,
	int,
	map,
	method,
	nullable,
	obj,
	oneOf,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { EXECUTION_MODES, MODEL_SCOPE_MODES } from "./model-scope.ts";
import { pccPlugin } from "./plugin.ts";

export const TimeReminderEntry = pccPlugin.entry<{ observedAt: number }>(
	"time-reminder",
);

export { messages } from "./messages.ts";

const ExecutionModeSchema = oneOf(...EXECUTION_MODES);
const ModelScopeSchema = oneOf(...MODEL_SCOPE_MODES);
const ModelOverridesSchema = map(bool());

/** PCC settings thing kind (`howaboua.pcc.settings`), overridable per workspace/session. */
export const PccSettingsKind = pccPlugin.thing("settings", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		viewImageFallback: bool(),
		imageDescriptionModel: str(),
		toolDetails: oneOf("minimal", "compact", "preview"),
		toolRenaming: bool(),
		compactGuidelines: bool(),
		autoReasoning: bool(),
		timeReminderMinutes: int({ min: 0, max: 1440 }),
		modelScope: ModelScopeSchema,
		modelOverrides: ModelOverridesSchema,
		executionMode: ExecutionModeSchema,
		allowShell: bool(),
	},
	methods: {
		setViewImageFallback: method(obj({ value: bool() }), bool()),
		setImageDescriptionModel: method(obj({ value: str() }), str()),
		setToolDetails: method(
			obj({ value: oneOf("minimal", "compact", "preview") }),
			oneOf("minimal", "compact", "preview"),
		),
		setToolRenaming: method(obj({ value: bool() }), bool()),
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
		setExecutionMode: method(
			obj({ mode: ExecutionModeSchema }),
			ExecutionModeSchema,
		),
		setAllowShell: method(obj({ enabled: bool() }), bool()),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"viewImageFallback",
				"imageDescriptionModel",
				"toolDetails",
				"toolRenaming",
				"compactGuidelines",
				"autoReasoning",
				"timeReminderMinutes",
				"modelScope",
				"modelOverrides",
				"executionMode",
				"allowShell",
			],
			atLeast: viewer,
		},
		display: {
			label: messages.message("toolDetails"),
			for: "people",
			gives: ["toolDetails", "toolRenaming"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"viewImageFallback",
				"imageDescriptionModel",
				"toolDetails",
				"toolRenaming",
				"compactGuidelines",
				"autoReasoning",
				"timeReminderMinutes",
				"modelScope",
				"modelOverrides",
				"executionMode",
				"allowShell",
				"setViewImageFallback",
				"setImageDescriptionModel",
				"setToolDetails",
				"setToolRenaming",
				"setCompactGuidelines",
				"setAutoReasoning",
				"setTimeReminderMinutes",
				"setModelScope",
				"setModelOverride",
				"setExecutionMode",
				"setAllowShell",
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
