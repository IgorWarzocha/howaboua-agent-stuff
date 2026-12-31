// Shared Layer 1 optional cross-plugin registry tokens for Guardian semantic action policies.
// Browser/worker import-safe: declares pure types and Chord registries only.
import { plugin } from "@earendil-works/pi-roam/v1";

const guardian = plugin("howaboua.guardian");

export interface SemanticAction {
	/** Dotted semantic action name (no collision with agentTool `__` names), e.g. "browser.user". */
	readonly action: string;
	/** Target string matched by rule `pattern` regex, e.g. hostname, project_id, channel/action. */
	readonly target: string;
	/** Concise human-readable summary for ApprovalForm (never secrets). */
	readonly summary: string;
}

export interface ActionClassifier {
	readonly tools: readonly string[];
	/** Pure, synchronous, non-throwing; returns 0..N actions (array closes batch smuggling). */
	readonly classify: (
		tool: string,
		args: Readonly<Record<string, unknown>>,
		conversation?: string,
	) => readonly SemanticAction[];
}

export interface ActionPreset {
	readonly action: string;
	readonly label: string;
	readonly targetPlaceholder?: string;
}

export const GuardianActionClassifiers = guardian.registry<
	ActionClassifier | undefined,
	readonly ActionClassifier[]
>("action-classifiers", { version: 1 });

export const GuardianActionCatalog = guardian.registry<
	readonly ActionPreset[] | undefined,
	readonly ActionPreset[]
>("action-catalog", { version: 1 });
