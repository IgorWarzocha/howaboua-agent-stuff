import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DiscaConfig } from "../config.ts";
import { buildAliasPattern } from "../policy.ts";

const MIN_WORD_LENGTH = 2;
const MAX_WORD_LENGTH = 80;
const MAX_FILE_BYTES = 32 * 1024;
const PAGE_TTL_MS = 15_000;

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

/** Cache the compiled wake-word pattern and refresh on demand (Page with timestamp TTL, else disk file). */
export function createWakeWordMatcher(
	config: Pick<
		DiscaConfig,
		| "projectRoot"
		| "checkProject"
		| "triggerAliases"
		| "wakeWordsFile"
		| "wakeWords"
	>,
): () => Promise<WakeWordPatterns> {
	const filePath =
		config.projectRoot && join(config.projectRoot, config.wakeWordsFile);
	const aliasPattern = buildAliasPattern(config.triggerAliases);
	let fileCache: { stamp: string; topicPattern: RegExp | null } | undefined;
	let pageCache:
		| { id: string; at: number; text: string; topicPattern: RegExp | null }
		| undefined;

	return async () => {
		const pageId = config.wakeWords?.page();
		if (pageId && config.wakeWords) {
			const now = Date.now();
			if (
				pageCache &&
				pageCache.id === pageId &&
				now - pageCache.at < PAGE_TTL_MS
			)
				return { aliasPattern, topicPattern: pageCache.topicPattern };
			const raw = await config.wakeWords.read(pageId).catch(() => undefined);
			if (raw === undefined) {
				if (pageCache?.id === pageId) {
					pageCache.at = now;
					return { aliasPattern, topicPattern: pageCache.topicPattern };
				}
				return { aliasPattern, topicPattern: null };
			}
			if (Buffer.byteLength(raw, "utf8") > MAX_FILE_BYTES) {
				pageCache = { id: pageId, at: now, text: "", topicPattern: null };
				return { aliasPattern, topicPattern: null };
			}
			if (pageCache?.id === pageId && pageCache.text === raw) {
				pageCache.at = now;
				return { aliasPattern, topicPattern: pageCache.topicPattern };
			}
			const topicPattern = buildAliasPattern(parseWakeWords(raw));
			pageCache = { id: pageId, at: now, text: raw, topicPattern };
			return { aliasPattern, topicPattern };
		}
		if (!filePath) return { aliasPattern, topicPattern: null };
		try {
			await config.checkProject();
			const info = await stat(filePath);
			if (!info.isFile() || info.size > MAX_FILE_BYTES) {
				fileCache = undefined;
				return { aliasPattern, topicPattern: null };
			}
			const stamp = `${info.mtimeMs}:${info.size}`;
			if (fileCache?.stamp === stamp)
				return { aliasPattern, topicPattern: fileCache.topicPattern };
			const raw = await readFile(filePath, "utf8");
			const topicPattern = buildAliasPattern(parseWakeWords(raw));
			fileCache = { stamp, topicPattern };
			return { aliasPattern, topicPattern };
		} catch {
			fileCache = undefined;
			return { aliasPattern, topicPattern: null };
		}
	};
}
