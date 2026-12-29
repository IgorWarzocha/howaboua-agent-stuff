// Minimal client/shared Markdown helpers (path normalization, frontmatter editor, heading outline, excerpts, and note patching).
// Server-side parsing, link indexing, natural daily dates, diagnostics, unlinked mentions, completions, transclusion, and graph logic live in `oxide/` (Blood -> WASM).

interface ParsedFrontmatter {
	readonly raw: Record<string, string>;
	readonly title?: string;
	readonly description?: string;
	readonly noteType?: string;
	readonly tags: readonly string[];
	readonly aliases: readonly string[];
	readonly body: string;
	readonly hasFrontmatter: boolean;
}

export interface ExtractedHeading {
	readonly level: number;
	readonly text: string;
	readonly slug: string;
	readonly line: number;
}

export function normalizeNotePath(raw: string): string {
	const cleaned = raw
		.trim()
		.replaceAll("\\", "/")
		.replace(/^\/+/, "")
		.replace(/\/+$/, "");
	const parts: string[] = [];
	for (const segment of cleaned.split("/")) {
		const part = segment.trim();
		if (!part || part === ".") continue;
		if (part === "..") {
			parts.pop();
			continue;
		}
		parts.push(part);
	}
	if (parts.length === 0) return "untitled.md";
	const last = parts[parts.length - 1]!;
	parts[parts.length - 1] =
		`${last.replace(/\.(?:md|markdown|txt)$/iu, "") || "untitled"}.md`;
	return parts.join("/");
}

function unquote(value: string): string {
	const trimmed = value.trim();
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'"))
	) {
		return trimmed.slice(1, -1).trim();
	}
	return trimmed;
}

function parseListValue(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		return trimmed
			.slice(1, -1)
			.split(",")
			.map((item) => unquote(item))
			.filter(Boolean);
	}
	if (trimmed.includes(",")) {
		return trimmed
			.split(",")
			.map((item) => unquote(item))
			.filter(Boolean);
	}
	const single = unquote(trimmed);
	return single ? [single] : [];
}

function normalizeTag(raw: string): string {
	return raw
		.trim()
		.replace(/^#+/, "")
		.toLowerCase()
		.replace(/[^a-z0-9/_-]+/g, "-")
		.replace(/^[-/]+|[-/]+$/g, "");
}

function matchFrontmatter(normalized: string) {
	return normalized.startsWith("---\n")
		? /^---\n([\s\S]*?)^[ \t]*---[ \t]*(?:\n|$)/m.exec(normalized)
		: null;
}

export function parseFrontmatter(content: string): ParsedFrontmatter {
	const normalized = content.replaceAll("\r\n", "\n");
	const match = matchFrontmatter(normalized);
	if (!match) {
		return {
			raw: {},
			tags: [],
			aliases: [],
			body: normalized,
			hasFrontmatter: false,
		};
	}

	// Preserve recognised fields even when the surrounding text isn't safe to hide.
	const lines = match[1]!.split("\n");
	let metadataOnly = true;
	const raw: Record<string, string> = {};
	const lists: Record<string, string[]> = {};
	let activeListKey: string | null = null;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const listItem = /^\s*-\s+(.*)$/.exec(line);
		if (listItem && activeListKey) {
			const val = unquote(listItem[1] ?? "");
			if (val) {
				const arr = lists[activeListKey] ?? [];
				arr.push(val);
				lists[activeListKey] = arr;
				raw[activeListKey] = arr.join(", ");
			}
			continue;
		}
		if (/^[ \t]/.test(line)) {
			// Skip indented continuation lines (nested mappings or multiline scalars).
			continue;
		}
		const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
		if (!kv) {
			if (line.trim() && !line.startsWith("#")) metadataOnly = false;
			activeListKey = null;
			continue;
		}
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(line)) metadataOnly = false;
		const key = kv[1]!.trim();
		const value = (kv[2] ?? "").trim();
		if (!value) {
			// Treat as a list only if the next non-empty line is a list item.
			let nextNonEmpty = i + 1;
			while (
				nextNonEmpty < lines.length &&
				lines[nextNonEmpty]!.trim() === ""
			) {
				nextNonEmpty += 1;
			}
			if (
				nextNonEmpty < lines.length &&
				/^\s*-\s+/.test(lines[nextNonEmpty]!)
			) {
				activeListKey = key;
				lists[key] = lists[key] ?? [];
			} else {
				activeListKey = null;
			}
		} else if (/^[|>][-+]?\d*$/.test(value)) {
			// Omit YAML block-scalar indicator from flat inspector properties.
			activeListKey = null;
		} else {
			activeListKey = null;
			if (value.startsWith("[") && value.endsWith("]")) {
				const parsed = parseListValue(value);
				lists[key] = parsed;
				raw[key] = parsed.join(", ");
			} else {
				raw[key] = unquote(value);
			}
		}
	}

	const tagCandidates = [
		...(lists["tags"] ?? (raw["tags"] ? parseListValue(raw["tags"]) : [])),
		...(lists["tag"] ?? (raw["tag"] ? parseListValue(raw["tag"]) : [])),
	];
	const tags = [...new Set(tagCandidates.map(normalizeTag).filter(Boolean))];

	const aliasCandidates = [
		...(lists["aliases"] ??
			(raw["aliases"] ? parseListValue(raw["aliases"]) : [])),
		...(lists["alias"] ?? (raw["alias"] ? parseListValue(raw["alias"]) : [])),
	];
	const aliases = [
		...new Set(aliasCandidates.map((a) => a.trim()).filter(Boolean)),
	];

	const title = raw["title"]?.trim() || undefined;
	const description = raw["description"]?.trim() || undefined;
	const noteType = raw["type"]?.trim().toLowerCase() || undefined;

	const hasFrontmatter = metadataOnly && Object.keys(raw).length > 0;
	return {
		raw,
		...(title ? { title } : {}),
		...(description ? { description } : {}),
		...(noteType ? { noteType } : {}),
		tags,
		aliases,
		body: hasFrontmatter ? normalized.slice(match[0].length) : normalized,
		hasFrontmatter,
	};
}

function serializeYamlValue(key: string, value: string): string {
	if (key === "tags" || key === "aliases") {
		const items = parseListValue(value);
		if (items.length === 0) return "";
		return `${key}: [${items.map((item) => (item.includes(",") || item.includes(":") ? JSON.stringify(item) : item)).join(", ")}]`;
	}
	const trimmed = value.trim();
	if (!trimmed) return "";
	const needsQuote = /[:#[\]{}&*!|>'"%@`]|^\s|\s$/.test(trimmed);
	return `${key}: ${needsQuote ? JSON.stringify(trimmed) : trimmed}`;
}

function isTopLevelYamlKey(line: string): string | null {
	const m = /^([A-Za-z0-9_-]+)\s*:/.exec(line);
	return m ? m[1]! : null;
}

function yamlBlockEnd(lines: readonly string[], start: number): number {
	let j = start + 1;
	while (j < lines.length) {
		const ln = lines[j]!;
		if (/^[ \t]/.test(ln)) {
			j += 1;
			continue;
		}
		if (ln.trim() === "") {
			let k = j + 1;
			while (k < lines.length && lines[k]!.trim() === "") k += 1;
			if (k < lines.length && /^[ \t]/.test(lines[k]!)) {
				j = k + 1;
				continue;
			}
			break;
		}
		break;
	}
	return j;
}

export function updateFrontmatter(
	content: string,
	patch: Record<string, string | null>,
): string {
	const patchMap = new Map<string, string>();
	for (const [k, v] of Object.entries(patch)) {
		const key = k.trim();
		if (key) patchMap.set(key, v === null ? "" : v.trim());
	}
	if (patchMap.size === 0) return content;

	const normalized = content.replaceAll("\r\n", "\n");
	const fmMatch = matchFrontmatter(normalized);
	const outLines: string[] = [];
	const handled = new Set<string>();

	if (fmMatch) {
		const fmLines = fmMatch[1]!.split("\n");
		fmLines.pop(); // The closing delimiter starts on its own line.
		let i = 0;
		while (i < fmLines.length) {
			const key = isTopLevelYamlKey(fmLines[i]!);
			if (!key) {
				outLines.push(fmLines[i]!);
				i += 1;
				continue;
			}
			const blockEnd = yamlBlockEnd(fmLines, i);
			if (patchMap.has(key)) {
				handled.add(key);
				const nextVal = patchMap.get(key)!;
				if (nextVal) {
					const line = serializeYamlValue(key, nextVal);
					if (line) outLines.push(line);
				}
			} else {
				for (let bi = i; bi < blockEnd; bi++) {
					outLines.push(fmLines[bi]!);
				}
			}
			i = blockEnd;
		}
	}

	for (const [key, val] of patchMap) {
		if (handled.has(key) || !val) continue;
		const line = serializeYamlValue(key, val);
		if (line) outLines.push(line);
	}

	const body = fmMatch ? normalized.slice(fmMatch[0].length) : normalized;
	if (outLines.length === 0) {
		return body.replace(/^\n+/, "");
	}
	if (fmMatch) {
		return `---\n${outLines.join("\n")}\n---\n${body}`;
	}
	return `---\n${outLines.join("\n")}\n---\n\n${body.replace(/^\n+/, "")}`;
}

function stripCode(body: string): string {
	const lines = body.split("\n");
	let fence: string | null = null;
	return lines
		.map((line) => {
			const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
			if (fenceMatch) {
				const marker = fenceMatch[1]![0]!;
				if (!fence) fence = marker;
				else if (fence === marker) fence = null;
				return " ".repeat(line.length);
			}
			if (fence) return " ".repeat(line.length);
			return line.replace(/`[^`\n]+`/g, (m) => " ".repeat(m.length));
		})
		.join("\n");
}

// Native block markers count UTF-16 units after CRLF normalization, including frontmatter.
export function blockAnchorOffset(
	content: string,
	anchor: string,
): number | undefined {
	const normalized = content.replaceAll("\r\n", "\n");
	const { body } = parseFrontmatter(normalized);
	const key = anchor.toLowerCase();
	for (const match of stripCode(body).matchAll(
		/(?:^|[ \t])(\^[a-zA-Z0-9_-]+)[ \t]*$/gm,
	)) {
		if (match[1]!.toLowerCase() === key) {
			return (
				normalized.length - body.length + match.index + match[0].indexOf("^")
			);
		}
	}
	return undefined;
}

export function extractHeadings(content: string): ExtractedHeading[] {
	const fm = parseFrontmatter(content);
	const cleanLines = stripCode(fm.body).split("\n");
	const headings: ExtractedHeading[] = [];
	const seen = new Map<string, number>();

	for (let i = 0; i < cleanLines.length; i++) {
		const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(cleanLines[i] ?? "");
		if (!m) continue;
		const level = m[1]!.length;
		const text = m[2]!.trim();
		const baseSlug =
			text
				.toLowerCase()
				.replace(/[^a-z0-9\s-]/g, "")
				.trim()
				.replace(/\s+/g, "-") || "section";
		const count = seen.get(baseSlug) ?? 0;
		seen.set(baseSlug, count + 1);
		headings.push({
			level,
			text,
			slug: count === 0 ? baseSlug : `${baseSlug}-${count}`,
			line: i + 1,
		});
	}

	return headings;
}

export function defaultDailyTemplate(date: string): string {
	return [
		"---",
		"type: daily",
		`title: ${date}`,
		"tags: [daily]",
		"---",
		"",
		`# ${date}`,
		"",
		"## Notes",
		"",
		"- ",
		"",
	].join("\n");
}
