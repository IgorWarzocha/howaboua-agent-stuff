import type { ExtensionAPI, Skill } from "@earendil-works/pi-coding-agent";
import { catalogUpdate } from "./src/catalog-updates.js";
import { liveSkills } from "./src/live-skills.js";
import { claimOnlyCopy } from "./src/shared/only-copy/claim.js";
import { createSkillsTool, prepareSkillsCodeModeInput } from "./src/tool.js";

export { createSkillsTool, prepareSkillsCodeModeInput } from "./src/tool.js";

const CODE_MODE_PACKAGE = "@howaboua/pi-codex-conversion";
const CODE_MODE_MODULE = `${CODE_MODE_PACKAGE}/code-mode`;

export default async function skillsExtension(pi: ExtensionAPI): Promise<void> {
	if (!claimOnlyCopy(pi, "@howaboua/pi-better-skills-tool")) return;

	let loadedSkills: readonly Skill[] = [];
	pi.on("before_agent_start", async (event, ctx) => {
		const options = event.systemPromptOptions;
		const initial = options.skills;
		// Native /skill: expansion uses Pi's loader, not these prompt fields.
		options.skills = [];
		delete options.sections["skills"];
		delete options.sections["skill_catalog"];
		if (options.forceSystemPrompt !== undefined) {
			// Full-prompt overrides bypass sections. Preserve text outside catalog containers.
			options.forceSystemPrompt = options.forceSystemPrompt.replace(
				/<(skills|skill_catalog)>[\s\S]*?<\/\1>/g,
				"",
			);
		}
		// A discovery failure must not expose the catalog or erase the baseline.
		loadedSkills = initial;
		try {
			loadedSkills = await liveSkills(
				initial,
				ctx,
				pi.getSettings().skills ?? [],
			);
		} catch {
			return;
		}
		return catalogUpdate(pi, ctx, loadedSkills);
	});
	const tool = createSkillsTool({
		getLoadedSkills: () => loadedSkills,
	});
	pi.registerTool(tool);

	const registration = await registerSkillsInCodeMode(pi, tool);
	pi.on("session_shutdown", () => {
		registration?.unregister();
	});
}

async function registerSkillsInCodeMode(
	pi: ExtensionAPI,
	tool: ReturnType<typeof createSkillsTool>,
) {
	try {
		const { adaptToolForCodeMode, registerCodeModeExtensionTools } =
			await import("@howaboua/pi-codex-conversion/code-mode");
		return registerCodeModeExtensionTools(pi, () => [
			adaptToolForCodeMode(
				{
					...tool,
					description:
						tool.description + '. Example: tools.skills("read <skill>")',
				},
				{
					kind: "freeform",
					discovery: "empty",
					prepareInput: prepareSkillsCodeModeInput,
				},
			),
		]);
	} catch (error) {
		if (isMissingCodeModeExtension(error)) return undefined;
		if (isOutdatedCodeModeExtension(error)) {
			throw new Error(
				"Update " +
					CODE_MODE_PACKAGE +
					" to 3.0.24 or newer to use Better Skills with it",
				{ cause: error },
			);
		}
		throw error;
	}
}

function isMissingCodeModeExtension(error: unknown): boolean {
	if (
		!error ||
		typeof error !== "object" ||
		!("code" in error) ||
		!("message" in error) ||
		typeof error.message !== "string"
	)
		return false;
	if (
		error.code !== "ERR_MODULE_NOT_FOUND" &&
		error.code !== "MODULE_NOT_FOUND"
	)
		return false;
	const missing = error.message.match(
		/Cannot find (?:package|module) ['"]([^'"]+)['"]/,
	)?.[1];
	return missing === CODE_MODE_PACKAGE || missing === CODE_MODE_MODULE;
}

function isOutdatedCodeModeExtension(error: unknown): boolean {
	if (
		!error ||
		typeof error !== "object" ||
		!("code" in error) ||
		!("message" in error) ||
		typeof error.message !== "string"
	)
		return false;
	return (
		(error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED" ||
			error.code === "ERR_UNSUPPORTED_DIR_IMPORT") &&
		(error.message.includes(CODE_MODE_MODULE) ||
			(error.message.includes("Package subpath './code-mode'") &&
				error.message.includes(CODE_MODE_PACKAGE)))
	);
}
