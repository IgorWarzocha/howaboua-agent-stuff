import fs from "node:fs";
import path from "node:path";

import { isInsideRoot } from "./paths.js";

export interface DirProbeEntry {
	hasAgents: boolean;
	hasGit: boolean;
	checkedAt: number;
}

export class DirProbeCache {
	private readonly entries = new Map<string, DirProbeEntry>();
	private readonly ttlMs: number;
	private readonly maxEntries: number;

	constructor(ttlMs = 2_000, maxEntries = 2_048) {
		this.ttlMs = ttlMs;
		this.maxEntries = maxEntries;
	}

	probe(dir: string, now: number): DirProbeEntry {
		const cached = this.entries.get(dir);
		if (cached && now - cached.checkedAt <= this.ttlMs) {
			return cached;
		}
		const entry: DirProbeEntry = {
			hasAgents: fs.existsSync(path.join(dir, "AGENTS.md")),
			hasGit: fs.existsSync(path.join(dir, ".git")),
			checkedAt: now,
		};
		if (this.entries.size >= this.maxEntries && !this.entries.has(dir)) {
			this.entries.clear();
		}
		this.entries.set(dir, entry);
		return entry;
	}

	clear(): void {
		this.entries.clear();
	}
}

export function findAgentsFilesFromStartDir(
	startDir: string,
	cwdAgentsPath: string,
	cache?: DirProbeCache,
): string[] {
	if (!startDir) return [];
	const now = cache ? Date.now() : 0;
	const found: string[] = [];
	let dir = startDir;
	while (true) {
		const probe = cache
			? cache.probe(dir, now)
			: {
					hasAgents: fs.existsSync(path.join(dir, "AGENTS.md")),
					hasGit: fs.existsSync(path.join(dir, ".git")),
				};
		if (probe.hasAgents) {
			const candidate = path.join(dir, "AGENTS.md");
			if (candidate !== cwdAgentsPath) found.push(candidate);
		}
		if (probe.hasGit) break;
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return found.reverse();
}

export function findAgentsFiles(
	filePath: string,
	rootDir: string,
	cwdAgentsPath: string,
): string[] {
	if (!rootDir) return [];
	const agentsFiles: string[] = [];
	let dir = path.dirname(filePath);
	while (isInsideRoot(rootDir, dir)) {
		const candidate = path.join(dir, "AGENTS.md");
		if (candidate !== cwdAgentsPath && fs.existsSync(candidate))
			agentsFiles.push(candidate);
		if (dir === rootDir) break;
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return agentsFiles.reverse();
}
