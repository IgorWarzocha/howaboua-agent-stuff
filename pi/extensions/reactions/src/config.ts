import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Key, type KeyId, visibleWidth } from "@earendil-works/pi-tui";

import {
	defaultReactions,
	parseReactions,
	type Reaction,
} from "./shared/settings.ts";
const shortcutModifiers = ["ctrl", "shift", "alt", "super"] as const;
const baseKeys = new Map(
	Object.values(Key)
		.filter((key) => typeof key === "string")
		.map((key) => [key.toLowerCase(), key]),
);
function hasCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

function readOrCreateConfig(directory: string, path: string): string {
	try {
		return readFileSync(path, "utf8");
	} catch (error) {
		if (!hasCode(error, "ENOENT")) throw error;
	}

	const source = `${JSON.stringify(defaultReactions, null, 2)}\n`;
	mkdirSync(directory, { recursive: true });
	try {
		writeFileSync(path, source, { flag: "wx" });
		return source;
	} catch (error) {
		if (!hasCode(error, "EEXIST")) throw error;
		return readFileSync(path, "utf8");
	}
}

function normalizeShortcut(value: string): KeyId | undefined {
	let key = value.trim().toLowerCase();
	const modifiers = new Set<(typeof shortcutModifiers)[number]>();
	while (true) {
		const modifier = shortcutModifiers.find((name) =>
			key.startsWith(`${name}+`),
		);
		if (!modifier) break;
		if (modifiers.has(modifier)) return undefined;
		modifiers.add(modifier);
		key = key.slice(modifier.length + 1);
	}
	const base =
		key === "esc"
			? Key.escape
			: key === "return"
				? Key.enter
				: /^[a-z0-9]$/u.test(key)
					? key
					: baseKeys.get(key);
	if (!base) return undefined;
	const hasModifier = [...modifiers].some((modifier) => modifier !== "shift");
	if (!hasModifier && !/^f(?:[1-9]|1[0-2])$/u.test(base)) return undefined;
	// The base comes from Pi's Key table (or a single ASCII letter/digit) and
	// every modifier is supported and unique.
	return [
		...shortcutModifiers.filter((modifier) => modifiers.has(modifier)),
		base,
	].join("+") as KeyId;
}

export function loadReactions(): Reaction<KeyId>[] {
	const directory = getAgentDir();
	const path = join(directory, "reactions.json");
	try {
		return parseReactions(
			readOrCreateConfig(directory, path),
			visibleWidth,
			(shortcut, id) => {
				const normalized = normalizeShortcut(shortcut);
				if (!normalized) {
					throw new Error(
						`Reaction "${id}" needs a Pi key chord with ctrl, alt or super, or a function key (F1–F12).`,
					);
				}
				return normalized;
			},
		);
	} catch (error) {
		throw new Error(
			`Cannot load Pi Reactions settings at ${path}: ${error instanceof Error ? error.message : String(error)} Fix the file and run /reload.`,
			{ cause: error },
		);
	}
}
