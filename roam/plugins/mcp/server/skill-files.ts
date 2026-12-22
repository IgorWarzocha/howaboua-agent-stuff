// Skills as the worker asks for them: checked here, approved versions kept in the store.
import { invalid } from "@earendil-works/pi-roam/v1";
import type { McpConnection } from "../shared/connection.ts";
import {
	getSkill,
	readSkillFile,
	readSkillInstructions,
	skillRoot,
	skillVersion,
} from "../shared/skills.ts";

export async function skillEntry(
	connection: McpConnection,
	uri: string,
	approved: string | undefined,
	signal: AbortSignal | undefined,
) {
	const skill = await getSkill(connection, uri, signal);
	const version = skillVersion(skill) ?? "";
	const root = skillRoot(uri);
	return {
		uri,
		name: skill.name,
		description: skill.description,
		version,
		files:
			skill.files === "dynamic"
				? []
				: skill.files.map((file) => file.uri.slice(root.length + 1)),
		instructions: await readSkillInstructions(connection, skill, signal),
		approved: version !== "" && approved === version,
		changed: approved !== undefined && approved !== version,
	};
}

export async function skillFile(
	connection: McpConnection,
	uri: string,
	version: string,
	file: string,
	signal: AbortSignal | undefined,
): Promise<{ text?: string; blob?: string }> {
	const skill = await getSkill(connection, uri, signal);
	if ((skillVersion(skill) ?? "") !== version)
		throw invalid(
			"args",
			`mcp: the skill ${skill.name} changed. Load it again`,
		);
	const root = skillRoot(uri);
	const content = await readSkillFile(
		connection,
		skill,
		file.startsWith(root + "/") ? file : `${root}/${file.replace(/^\.\//, "")}`,
		signal,
	);
	return content.text === undefined
		? { blob: Buffer.from(content.bytes).toString("base64") }
		: { text: content.text };
}
