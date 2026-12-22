import { defineTool } from "@earendil-works/pi-coding-agent";
import { compile, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import { type LoadedSkill, discoverVisibleSkills } from "./discovery.js";
import { localSkillFiles } from "./skill-files.js";
import { runSkills } from "./shared/command.js";
import {
	SKILLS_USAGE,
	SKILLS_COMMAND,
	SKILLS_DESCRIPTION,
} from "./shared/tool-copy.js";

const SkillsParameters = obj({
	command: opt(str({ description: SKILLS_COMMAND })),
});
const checkParameters = compile(SkillsParameters).check;
type SkillsParameters = Static<typeof SkillsParameters>;

export interface SkillsToolOptions {
	globalRoot?: string;
	getLoadedSkills?(): readonly LoadedSkill[];
}

export function prepareSkillsCodeModeInput(input: unknown): SkillsParameters {
	if (
		input === undefined ||
		(input !== null &&
			typeof input === "object" &&
			Object.getPrototypeOf(input) === Object.prototype &&
			Reflect.ownKeys(input).length === 0)
	)
		return {};
	if (typeof input !== "string")
		throw new Error(
			'Expected a string command or no arguments: tools.skills() for discovery, tools.skills("read <skill>") to read',
		);
	return { command: input };
}

export function createSkillsTool(options: SkillsToolOptions = {}) {
	return defineTool({
		name: "skills",
		label: "Skills",
		description: SKILLS_DESCRIPTION,
		promptGuidelines: [
			"skills: Empty call at session start. SHOULD read always-applicable and task-relevant skills before work",
		],
		parameters: SkillsParameters,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (!checkParameters(params))
				throw new Error(
					"Invalid arguments. Call skills({}) to see the catalog and usage.",
				);
			const files = localSkillFiles(signal);
			const { output, skillReads } = await runSkills(
				params.command ?? "",
				files,
				() =>
					discoverVisibleSkills(
						{
							...(options.globalRoot ? { globalRoot: options.globalRoot } : {}),
							projectCwd: ctx.isProjectTrusted() ? ctx.cwd : undefined,
							loadedSkills: options.getLoadedSkills?.() ?? [],
						},
						files,
					),
				SKILLS_USAGE + '\nJS: tools.skills("read <skill>")',
			);
			return {
				content: [{ type: "text", text: output }],
				details: { skillReads },
			};
		},
	});
}
