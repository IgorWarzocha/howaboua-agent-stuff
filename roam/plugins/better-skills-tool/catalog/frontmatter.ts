import type { SkillDocument } from "../shared/skill-validation.ts";

const KEY_LINE_RE = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/;

/** Parse YAML frontmatter and body from a `SKILL.md` document. */
export function parseSkillDocument(
	content: string,
	label: string,
): SkillDocument {
	const lines = content
		.replace(/^\uFEFF/, "")
		.replace(/\r\n?/g, "\n")
		.split("\n");
	if (lines[0] !== "---") throw new Error(`${label}: missing YAML frontmatter`);
	const end = lines.findIndex(
		(line, index) => index > 0 && (line === "---" || line === "..."),
	);
	if (end < 0) throw new Error(`${label}: unterminated YAML frontmatter`);

	const rawFields = new Map<string, { first: string; under: string[] }>();
	for (let at = 1; at < end; at++) {
		const match = KEY_LINE_RE.exec(lines[at] ?? "");
		if (!match) continue;
		const key = match[1] ?? "";
		const first = (match[2] ?? "").trim();
		const under: string[] = [];
		while (at + 1 < end && /^(\s|$)/.test(lines[at + 1] ?? "")) {
			under.push(lines[++at] ?? "");
		}
		rawFields.set(key, { first, under });
	}

	const textField = (key: string): string | undefined => {
		const entry = rawFields.get(key);
		if (!entry) return undefined;
		return fieldValue(entry.first, entry.under);
	};

	const name = textField("name");
	const description = textField("description")?.trim();
	const compatibility = textField("compatibility");
	if (
		compatibility !== undefined &&
		(!compatibility.trim() || compatibility.length > 500)
	) {
		throw new Error(`${label}: compatibility must be 1-500 characters`);
	}

	const disableRaw = rawFields.get("disable-model-invocation");
	const disableValue = disableRaw
		? fieldValue(disableRaw.first, disableRaw.under).trim()
		: undefined;
	const disableModelInvocation = disableValue === "true";

	return {
		frontmatter: {
			...(name !== undefined ? { name } : {}),
			...(description !== undefined ? { description } : {}),
			disableModelInvocation,
		},
		body: lines
			.slice(end + 1)
			.join("\n")
			.trim(),
	};
}

function fieldValue(first: string, under: readonly string[]): string {
	if (/^[|>][+-]?\d*$/.test(first))
		return blockValue(first.startsWith("|"), under);
	const whole = [first, ...under.map((line) => line.trim())]
		.filter((part) => part !== "")
		.join(" ");
	if (whole.startsWith('"')) return doubleQuoted(whole);
	if (whole.startsWith("'"))
		return whole.slice(1, closingQuote(whole)).replaceAll("''", "'");
	return whole.replace(/\s+#.*$/, "");
}

function blockValue(literal: boolean, under: readonly string[]): string {
	const nonEmpty = under.filter((line) => line.trim() !== "");
	if (nonEmpty.length === 0) return "";
	const indent = Math.min(
		...nonEmpty.map((line) => /^\s*/.exec(line)?.[0].length ?? 0),
	);
	const lines = under.map((line) => line.slice(indent));
	return (
		literal
			? lines.join("\n")
			: lines.map((line) => (line === "" ? "\n" : line)).join(" ")
	).trim();
}

function doubleQuoted(whole: string): string {
	let at = 1;
	while (at < whole.length && whole[at] !== '"')
		at += whole[at] === "\\" ? 2 : 1;
	const inner = whole.slice(1, at);
	try {
		return JSON.parse(`"${inner}"`) as string;
	} catch {
		return inner;
	}
}

function closingQuote(whole: string): number {
	let at = 1;
	while (at < whole.length && !(whole[at] === "'" && whole[at + 1] !== "'"))
		at += whole[at] === "'" ? 2 : 1;
	return at;
}
