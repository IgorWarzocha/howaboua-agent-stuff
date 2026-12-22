import { stripMarkdownComments } from "../voice-core/prompt-markdown.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Write a template file atomically (wx, 0600) only if missing; returns true if created. */
export function seedPromptTemplate(
	promptPath: string,
	template: string,
): boolean {
	mkdirSync(dirname(promptPath), { recursive: true });
	try {
		writeFileSync(promptPath, template, {
			encoding: "utf8",
			flag: "wx",
			mode: 0o600,
		});
		return true;
	} catch (error) {
		if (hasFsCode(error, "EEXIST")) return false;
		throw error;
	}
}

export function readMarkdownPrompt(
	promptPath: string,
	label: string,
	optional = false,
): string | undefined {
	let source: string;
	try {
		source = readFileSync(promptPath, "utf8");
	} catch (error) {
		if (optional && hasFsCode(error, "ENOENT")) return undefined;
		throw new Error(
			`Could not read ${label} at ${promptPath}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
	try {
		return stripMarkdownComments(source, label);
	} catch (error) {
		throw new Error(
			`Invalid ${label} at ${promptPath}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
}

function hasFsCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}
