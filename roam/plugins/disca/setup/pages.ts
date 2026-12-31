import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import {
	type Context,
	invalid,
	type SessionId,
	type Source,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type DocumentId,
	DocumentKind,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	makeThing,
	thingIdFor,
	type Things,
} from "@earendil-works/pi-roam/v1/server";
import type { Reference } from "@earendil-works/pi-roam/v1";
import {
	type AgentSettings,
	DISCA_PAGES,
	DISCA_RULES_MAX,
	type DiscaId,
	type DiscaPage,
	type DiscaPages,
	type TuneSettings,
} from "../contract.ts";
import { PAGE_TITLES, starterPageMarkdown } from "../pages.ts";
import { discaPlugin } from "../plugin.ts";
import { problems } from "./check.ts";

const MAX_IMPORT_FILE_BYTES = 128 * 1024;
const MAX_IMPORT_FILES = 50;

const PAGE_KEYS: Readonly<Record<DiscaPage, string>> = {
	identity: "identity",
	workingRules: "working-rules",
	members: "members",
	curious: "curious",
	emoji: "emoji",
	wakeWords: "wake-words",
};

const pageKey = (thing: DiscaId, page: DiscaPage) =>
	`${discaPlugin.id(PAGE_KEYS[page])}:${thing}`;

const vaultPageKey = (thing: DiscaId, name: string) =>
	`${discaPlugin.id("vault")}:${thing}:${name}`;

function isInside(root: string, target: string): boolean {
	const rel = relative(root, target);
	return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
}

/** Ensures all 6 Roam Pages exist for this Disca thing in `session`, never overwriting live pages. */
export async function ensureDiscaPages(
	things: Reference<typeof Things>,
	thing: DiscaId,
	session: SessionId,
	name: string,
	current: DiscaPages,
	by: Source,
	ctx: Context,
): Promise<DiscaPages> {
	const workspace = session as unknown as WorkspaceId;
	const next: Record<DiscaPage, DocumentId> = { ...current };
	for (const page of DISCA_PAGES) {
		const existing = next[page];
		if (existing && (await things.nameOf({ thing: existing }, ctx)) !== null)
			continue;
		const made = await makeThing(
			things,
			DocumentKind,
			{
				workspace,
				name: PAGE_TITLES[page],
				input: { markdown: starterPageMarkdown(page, name) },
				by,
				key: pageKey(thing, page),
			},
			ctx,
		);
		next[page] = made.thing;
	}
	return next;
}

type DiskReader = {
	read(relPath: string): Promise<string | undefined>;
	listMarkdown(relDir: string): Promise<string[]>;
	skipped: string[];
};

async function createDiskReader(folder: string): Promise<DiskReader> {
	if (!isAbsolute(folder))
		throw invalid("args", "Give the full path of the folder.");
	const rootReal = await realpath(folder).catch(() => undefined);
	const rootInfo = rootReal
		? await stat(rootReal).catch(() => undefined)
		: undefined;
	if (!rootReal || !rootInfo?.isDirectory())
		throw invalid("args", "No readable folder there on Roam’s own machine.");

	let filesRead = 0;
	const skipped: string[] = [];

	const read = async (relPath: string): Promise<string | undefined> => {
		const candidate = resolve(rootReal, relPath);
		if (!isInside(rootReal, candidate)) {
			skipped.push(`${relPath} (outside folder)`);
			return undefined;
		}
		const real = await realpath(candidate).catch(() => undefined);
		if (!real) return undefined;
		if (!isInside(rootReal, real)) {
			skipped.push(`${relPath} (symlink outside folder)`);
			return undefined;
		}
		const info = await stat(real).catch(() => undefined);
		if (!info?.isFile()) return undefined;
		if (info.size > MAX_IMPORT_FILE_BYTES) {
			skipped.push(`${relPath} (exceeds 128 KB limit)`);
			return undefined;
		}
		if (filesRead >= MAX_IMPORT_FILES) {
			skipped.push(`${relPath} (file limit reached)`);
			return undefined;
		}
		filesRead += 1;
		return readFile(real, "utf8");
	};

	const listMarkdown = async (relDir: string): Promise<string[]> => {
		const candidate = resolve(rootReal, relDir);
		if (!isInside(rootReal, candidate)) return [];
		const real = await realpath(candidate).catch(() => undefined);
		if (!real || !isInside(rootReal, real)) return [];
		const info = await stat(real).catch(() => undefined);
		if (!info?.isDirectory()) return [];
		const entries = await readdir(real, { withFileTypes: true }).catch(
			() => [],
		);
		return entries
			.filter(
				(entry) =>
					!entry.name.startsWith(".") &&
					entry.name !== "index.md" &&
					entry.name.endsWith(".md"),
			)
			.map((entry) => entry.name)
			.sort((a, b) => a.localeCompare(b));
	};

	return { read, listMarkdown, skipped };
}

async function mergeVaultSection(
	reader: DiskReader,
	relDir: string,
	fallback: string,
): Promise<{ markdown: string; fromDisk: boolean }> {
	const index = (await reader.read(`${relDir}/index.md`))?.trim() ?? "";
	const names = await reader.listMarkdown(relDir);
	const parts: string[] = [];
	if (index) parts.push(index);
	for (const file of names) {
		const content = (await reader.read(`${relDir}/${file}`))?.trim();
		if (!content) continue;
		const heading = file.slice(0, -".md".length);
		parts.push(`## ${heading}\n\n${content}`);
	}
	if (!parts.length) return { markdown: fallback, fromDisk: false };
	return { markdown: parts.join("\n\n"), fromDisk: true };
}

/**
 * Non-destructively imports legacy disk identity/rules/vault files into Roam Pages and Hard Rules.
 * Never deletes disk files and never overwrites existing Roam Pages or non-empty Hard Rules.
 */
export async function importDiskPagesFromFolder(
	things: Reference<typeof Things>,
	thing: DiscaId,
	session: SessionId,
	folder: string,
	name: string,
	current: { readonly pages: DiscaPages; readonly hardRules: string },
	by: Source,
	ctx: Context,
): Promise<{
	pages: DiscaPages;
	hardRules: string;
	imported: string[];
	skipped: string[];
}> {
	const reader = await createDiskReader(folder);
	const workspace = session as unknown as WorkspaceId;
	const pi = await things.pi({}, ctx);
	const imported: string[] = [];
	const skipped: string[] = reader.skipped;

	let hardRules = current.hardRules;
	let rulesOverflow = "";
	const diskRules = (await reader.read("DISCA-RULES.md"))?.trim() ?? "";
	if (diskRules) {
		if (hardRules.trim()) {
			skipped.push("DISCA-RULES.md (hard rules already set)");
		} else if (diskRules.length > DISCA_RULES_MAX) {
			hardRules = diskRules.slice(0, DISCA_RULES_MAX);
			rulesOverflow = diskRules.slice(DISCA_RULES_MAX).trim();
			imported.push(
				"DISCA-RULES.md -> Hard Rules (+ overflow in Working Rules)",
			);
		} else {
			hardRules = diskRules;
			imported.push("DISCA-RULES.md -> Hard Rules");
		}
	}

	const ensureOne = async (
		page: DiscaPage,
		markdown: string,
		sourceLabel: string,
	): Promise<DocumentId> => {
		const existing = current.pages[page];
		if (existing && (await things.nameOf({ thing: existing }, ctx)) !== null) {
			skipped.push(`${PAGE_TITLES[page]} (page already exists)`);
			return existing;
		}
		const key = pageKey(thing, page);
		const derived = thingIdFor(pi, DocumentKind, key);
		if ((await things.nameOf({ thing: derived }, ctx)) !== null) {
			skipped.push(`${PAGE_TITLES[page]} (page already exists)`);
			return derived;
		}
		const made = await makeThing(
			things,
			DocumentKind,
			{
				workspace,
				name: PAGE_TITLES[page],
				input: { markdown },
				by,
				key,
			},
			ctx,
		);
		imported.push(`${sourceLabel} -> ${PAGE_TITLES[page]}`);
		return made.thing;
	};

	const diskIdentity = (await reader.read("DISCA.md"))?.trim() ?? "";
	const identity = await ensureOne(
		"identity",
		diskIdentity || starterPageMarkdown("identity", name),
		diskIdentity ? "DISCA.md" : "starter",
	);

	const diskTodo = (await reader.read("TODO.md"))?.trim() ?? "";
	const workingBody = [
		diskTodo || starterPageMarkdown("workingRules", name).trim(),
		...(rulesOverflow
			? [`## Imported DISCA-RULES.md overflow\n\n${rulesOverflow}`]
			: []),
	].join("\n\n");
	const workingRules = await ensureOne(
		"workingRules",
		workingBody,
		diskTodo
			? "TODO.md"
			: rulesOverflow
				? "DISCA-RULES.md overflow"
				: "starter",
	);

	const membersMerged = await mergeVaultSection(
		reader,
		"vault/members",
		starterPageMarkdown("members", name),
	);
	const members = await ensureOne(
		"members",
		membersMerged.markdown,
		membersMerged.fromDisk ? "vault/members/" : "starter",
	);

	const curiousMerged = await mergeVaultSection(
		reader,
		"vault/curious",
		starterPageMarkdown("curious", name),
	);
	const curious = await ensureOne(
		"curious",
		curiousMerged.markdown,
		curiousMerged.fromDisk ? "vault/curious/" : "starter",
	);

	const diskEmoji = (await reader.read("vault/emoji.md"))?.trim() ?? "";
	const emoji = await ensureOne(
		"emoji",
		diskEmoji || starterPageMarkdown("emoji", name),
		diskEmoji ? "vault/emoji.md" : "starter",
	);

	const diskWakeWords =
		(await reader.read("vault/wake-words.txt"))?.trim() ?? "";
	const wakeWords = await ensureOne(
		"wakeWords",
		diskWakeWords || starterPageMarkdown("wakeWords", name),
		diskWakeWords ? "vault/wake-words.txt" : "starter",
	);

	// Loose vault/*.md files (excluding index.md and emoji.md) become extra Roam Pages.
	const looseVault = (await reader.listMarkdown("vault")).filter(
		(file) => file !== "emoji.md",
	);
	for (const file of looseVault) {
		const content = (await reader.read(`vault/${file}`))?.trim();
		if (!content) continue;
		const base = file.slice(0, -".md".length);
		const title = `Vault: ${base}`;
		const key = vaultPageKey(thing, base);
		const derived = thingIdFor(pi, DocumentKind, key);
		if ((await things.nameOf({ thing: derived }, ctx)) !== null) {
			skipped.push(`vault/${file} (page already exists)`);
			continue;
		}
		await makeThing(
			things,
			DocumentKind,
			{ workspace, name: title, input: { markdown: content }, by, key },
			ctx,
		);
		imported.push(`vault/${file} -> ${title}`);
	}

	return {
		pages: { identity, workingRules, members, curious, emoji, wakeWords },
		hardRules,
		imported,
		skipped,
	};
}

/** Merges strictly allowed operational tuning fields and validates against `problems()`. */
export function applyTune(
	current: AgentSettings,
	patch: TuneSettings,
): AgentSettings {
	const next: AgentSettings = {
		...current,
		...(patch.timeZone !== undefined ? { timeZone: patch.timeZone } : {}),
		...(patch.naps !== undefined ? { naps: patch.naps } : {}),
		...(patch.dreams !== undefined ? { dreams: patch.dreams } : {}),
		...(patch.contextTokens !== undefined
			? { contextTokens: patch.contextTokens }
			: {}),
		threads: {
			...current.threads,
			...(patch.threads?.separate !== undefined
				? { separate: patch.threads.separate }
				: {}),
			...(patch.threads?.contextTokens !== undefined
				? { contextTokens: patch.threads.contextTokens }
				: {}),
			...(patch.threads?.quietMinutes !== undefined
				? { quietMinutes: patch.threads.quietMinutes }
				: {}),
		},
		discord: {
			...current.discord,
			...(patch.discord?.statusText !== undefined
				? { statusText: patch.discord.statusText }
				: {}),
			...(patch.discord?.statusType !== undefined
				? { statusType: patch.discord.statusType }
				: {}),
			...(patch.discord?.wakeMin !== undefined
				? { wakeMin: patch.discord.wakeMin }
				: {}),
			...(patch.discord?.wakeMax !== undefined
				? { wakeMax: patch.discord.wakeMax }
				: {}),
			...(patch.discord?.aliases !== undefined
				? { aliases: patch.discord.aliases }
				: {}),
		},
	};
	const found = problems(next);
	if (found.length) throw invalid("args", found.join(" "));
	return next;
}
