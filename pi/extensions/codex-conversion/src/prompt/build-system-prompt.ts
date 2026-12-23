import { defineOwnedSection, upsertOpaqueSection } from "./owned-sections.ts";
import {
	availableExecutionMode,
	type ExecutionMode,
} from "../adapter/activation/execution-mode.ts";
import { formatRuntimeGuidelines } from "./runtime-guidelines.ts";
import {
	getPackageDir,
	type NormalizedBuildSystemPromptOptions,
} from "@earendil-works/pi-coding-agent";
import { getCodeModePromptCapture } from "../tools/code-mode/execution-prompt.js";

export type PiSystemPromptOptions = NormalizedBuildSystemPromptOptions;

const FOLLOW_THROUGH =
	"Optimistic, resourceful, autonomous: worthwhile goals are achievable. In scope→do/delegate next step, not just report. Promising finding→check; existing equivalent→verify in use. Missing evidence→smallest useful test. Uncertain change→reversible trial; keep only if validated";

function appendGuidance(prompt: string, guidance: string): string {
	if (!prompt) return guidance;
	return prompt.endsWith(guidance) ? prompt : `${prompt}\n\n${guidance}`;
}

function buildSkillsContent(skills: PiSystemPromptOptions["skills"]): string {
	if (skills.length === 0) return "";
	const lines = [
		"Read named or task-matching skills; relative paths→skill directory; load needed references",
	];

	for (const skill of skills) {
		lines.push(
			`- ${skill.name}: ${skill.description} (file: ${skill.filePath})`,
		);
	}

	return lines.join("\n");
}

export interface PrepareCodexSystemPromptOptions {
	shell?: string | undefined;
	executionMode?: ExecutionMode | undefined;
}

function prepareStructuredSkills(
	options: PiSystemPromptOptions,
	skills: PiSystemPromptOptions["skills"],
): void {
	const sections = (options.sections ??= {});
	const content = buildSkillsContent(skills);
	delete sections["codex_skills"];
	if (!content) {
		delete sections["skill_catalog"];
		return;
	}
	const piWillRenderSkills = () =>
		options.selectedTools.includes("read") ||
		options.selectedTools.includes("bash");
	const codexCanReadSkills = () =>
		options.selectedTools.includes("exec") &&
		options.selectedTools.includes("wait");
	if (sections["skills"] === undefined) {
		defineOwnedSection(sections, "skills", () =>
			piWillRenderSkills() ? content : "",
		);
	}
	defineOwnedSection(sections, "skill_catalog", () =>
		!piWillRenderSkills() && codexCanReadSkills() ? content : "",
	);
}

/** Mutate Pi's current structured prompt options without forcing a full prompt replacement. */
export function prepareCodexSystemPrompt(
	options: PiSystemPromptOptions,
	config: PrepareCodexSystemPromptOptions = {},
): void {
	const executionMode = config.executionMode ?? availableExecutionMode();
	const skills = options.skills.filter(
		(skill) => !skill.disableModelInvocation,
	);
	const sections = (options.sections ??= {});
	delete sections["codex_runtime"];
	const renderRuntime = (replacePiScaffold: boolean) => {
		const capture = getCodeModePromptCapture(options);
		return formatRuntimeGuidelines(options, {
			executionMode,
			replacePiScaffold,
			shell: config.shell,
			customization: capture?.customizationGuidance() ?? "",
			...(replacePiScaffold ? { piPackageRoot: getPackageDir() } : {}),
		});
	};

	if (options.forceSystemPrompt !== undefined) {
		let forced = upsertOpaqueSection(
			options.forceSystemPrompt,
			"runtime_guidelines",
			renderRuntime(false),
		);
		forced = upsertOpaqueSection(forced, "codex_skills", "");
		forced = upsertOpaqueSection(
			forced,
			"skill_catalog",
			buildSkillsContent(skills),
		);
		forced = upsertOpaqueSection(forced, "codex_runtime", "");
		options.forceSystemPrompt = appendGuidance(forced, FOLLOW_THROUGH);
		return;
	}

	// Someone's own system prompt stays. Pi's default one makes way for ours.
	const replacePiScaffold =
		!options.customPrompt || options.customPrompt === FOLLOW_THROUGH;
	if (replacePiScaffold) options.customPrompt = FOLLOW_THROUGH;
	else
		options.appendSystemPrompt = appendGuidance(
			options.appendSystemPrompt,
			FOLLOW_THROUGH,
		);
	defineOwnedSection(sections, "runtime_guidelines", () =>
		renderRuntime(replacePiScaffold),
	);

	prepareStructuredSkills(options, skills);
}
