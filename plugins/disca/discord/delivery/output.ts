export interface DiscordOutputBlock {
	target: string;
	content: string;
	files: string[];
}

const MARKER_LINE = /^\[([^\]\r\n]+)\][ \t]*:?[ \t]*(.*)$/u;
const FILE_LINE = /^!\(\s*([^)\r\n]+?)\s*\)$/u;
const ROUTE_HANDLE = /^(?:c|m[1-9]\d*)$/u;

export function parseDiscordOutput(text: string): DiscordOutputBlock[] {
	const blocks: DiscordOutputBlock[] = [];
	let current: { target: string; lines: string[]; files: string[] } | undefined;

	const flush = () => {
		if (!current) return;
		const content = current.lines.join("\n").trim();
		if (content || current.files.length > 0) {
			blocks.push({ target: current.target, content, files: current.files });
		}
	};

	let fence: string | undefined;
	for (const line of text.split(/\r?\n/u)) {
		const fenceLine = /^\s*(```+|~~~+)(.*)$/u.exec(line);
		if (fence) {
			current?.lines.push(line);
			const delimiter = fenceLine?.[1];
			if (delimiter?.startsWith(fence) && !fenceLine?.[2]?.trim())
				fence = undefined;
			continue;
		}
		if (fenceLine?.[1]) {
			fence = fenceLine[1];
			current?.lines.push(line);
			continue;
		}
		const match = line.match(MARKER_LINE);
		const target = match?.[1]?.trim();
		if (target && isRouteTarget(target)) {
			flush();
			current = { target, lines: [match?.[2] ?? ""], files: [] };
			continue;
		}
		if (current) {
			const file = line.match(FILE_LINE);
			if (file?.[1]) current.files.push(file[1].trim());
			else current.lines.push(line);
		}
	}
	flush();
	return blocks;
}

export async function resolveMessageMentions(
	text: string,
	resolveAuthor: (handle: string) => Promise<string>,
): Promise<string> {
	const matches = [...text.matchAll(/<@(m[1-9]\d*)>/gu)];
	let resolved = text;
	for (const match of matches) {
		const handle = match[1];
		if (!handle) continue;
		const id = await resolveAuthor(handle);
		if (!/^\d{17,20}$/u.test(id))
			throw new Error(`Invalid author for ${handle}.`);
		resolved = resolved.replace(match[0], `<@${id}>`);
	}
	return resolved;
}

function isRouteTarget(target: string): boolean {
	return ROUTE_HANDLE.test(target);
}
