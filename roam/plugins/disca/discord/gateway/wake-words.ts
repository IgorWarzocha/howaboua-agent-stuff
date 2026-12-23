import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DiscaConfig } from "../config.ts";
import { buildAliasPattern } from "../policy.ts";

const MIN_WORD_LENGTH = 2;
const MAX_WORD_LENGTH = 80;
const MAX_FILE_BYTES = 32 * 1024;

function parseWakeWords(content: string): string[] {
	const words: string[] = [];
	for (const line of content.split(/\r?\n/u)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		if (trimmed.length < MIN_WORD_LENGTH || trimmed.length > MAX_WORD_LENGTH)
			continue;
		words.push(trimmed);
	}
	return words;
}

export type WakeWordPatterns = {
	aliasPattern: RegExp | null;
	topicPattern: RegExp | null;
};

/** Cache the compiled wake-word pattern and refresh live whenever the file changes. */
export function createWakeWordMatcher(
	config: Pick<DiscaConfig, "projectRoot" | "triggerAliases" | "wakeWordsFile">,
): () => Promise<WakeWordPatterns> {
	const filePath = join(config.projectRoot, config.wakeWordsFile);
	const aliasPattern = buildAliasPattern(config.triggerAliases);
	let cached: { stamp: string; topicPattern: RegExp | null } | undefined;

	return async () => {
		try {
			const info = await stat(filePath);
			if (!info.isFile() || info.size > MAX_FILE_BYTES) {
				cached = undefined;
				return { aliasPattern, topicPattern: null };
			}
			const stamp = `${info.mtimeMs}:${info.size}`;
			if (cached?.stamp === stamp)
				return { aliasPattern, topicPattern: cached.topicPattern };
			const raw = await readFile(filePath, "utf8");
			const topicPattern = buildAliasPattern(parseWakeWords(raw));
			cached = { stamp, topicPattern };
			return { aliasPattern, topicPattern };
		} catch {
			cached = undefined;
			return { aliasPattern, topicPattern: null };
		}
	};
}
