const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface SkillDocument {
	readonly frontmatter: {
		readonly name?: string;
		readonly description?: string;
		readonly disableModelInvocation: boolean;
	};
	readonly body: string;
}

interface SkillFields {
	readonly name: string;
	readonly description: string;
	readonly packageName: string;
	readonly body: string;
}

export function isKebabCase(name: string): boolean {
	return KEBAB_RE.test(name);
}

/** Whether `name` is a valid kebab-case skill or category identifier. */
export function isValidSkillIdentifier(name: string): boolean {
	return name.length <= MAX_NAME_LENGTH && isKebabCase(name);
}

/** Validate required skill fields and kebab-case naming rules. */
export function validateSkill(skill: SkillFields, folder?: string): void {
	const errors: string[] = [];
	if (!skill.name) errors.push("name is required");
	else {
		if (skill.name.length > MAX_NAME_LENGTH)
			errors.push(`name exceeds ${MAX_NAME_LENGTH} characters`);
		if (!isKebabCase(skill.name)) {
			errors.push(
				"name must contain only lowercase letters, numbers, and single hyphens",
			);
		}
		if (folder !== undefined && skill.name !== folder) {
			errors.push(`name must match the skill directory (${folder})`);
		}
	}
	if (!skill.description?.trim()) errors.push("description is required");
	else if (skill.description.length > MAX_DESCRIPTION_LENGTH) {
		errors.push(`description exceeds ${MAX_DESCRIPTION_LENGTH} characters`);
	}
	if (!skill.body) errors.push("Markdown body is required");
	if (errors.length)
		throw new Error(`${skill.packageName}: ${errors.join("; ")}`);
}
