import { parse } from "yaml";
import {
	InvalidSkillDocument,
	type SkillDocument,
} from "../shared/skill-validation.ts";

function readDocument(content: string, label: string) {
	const lines = content
		.replace(/^\uFEFF/, "")
		.replace(/\r\n?/g, "\n")
		.split("\n");
	if (lines[0] !== "---")
		throw new InvalidSkillDocument(`${label}: missing YAML frontmatter`);
	const end = lines.findIndex(
		(line, index) => index > 0 && (line === "---" || line === "..."),
	);
	if (end < 0)
		throw new InvalidSkillDocument(`${label}: unterminated YAML frontmatter`);

	let fields: unknown;
	try {
		fields = parse(lines.slice(1, end).join("\n"));
	} catch (error) {
		throw new InvalidSkillDocument(
			`${label}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
	if (!fields || typeof fields !== "object" || Array.isArray(fields))
		throw new InvalidSkillDocument(`${label}: expected a YAML mapping`);
	return {
		fields,
		body: lines
			.slice(end + 1)
			.join("\n")
			.trim(),
	};
}

/** Everything the frontmatter says. A broken one says nothing. */
export function frontmatterFields(content: string): object {
	try {
		return readDocument(content, "").fields;
	} catch {
		return {};
	}
}

export function parseSkillDocument(
	content: string,
	label: string,
): SkillDocument {
	const { fields, body } = readDocument(content, label);

	return {
		frontmatter: {
			...("name" in fields && typeof fields.name === "string"
				? { name: fields.name }
				: {}),
			...("description" in fields && typeof fields.description === "string"
				? { description: fields.description.trim() }
				: {}),
			disableModelInvocation:
				"disable-model-invocation" in fields &&
				fields["disable-model-invocation"] === true,
		},
		body,
	};
}
