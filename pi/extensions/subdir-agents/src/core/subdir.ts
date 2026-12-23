import fs from "node:fs";
import path from "node:path";

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	DirProbeCache,
	findAgentsFilesFromStartDir,
} from "./subdir/agents-chain.js";
import { appendAgentsContext } from "./subdir/appendix.js";
import { collectBranchFingerprints } from "./subdir/branch-state.js";
import {
	type ContextFingerprint,
	fingerprint,
	mergePersistedContextDetails,
} from "./subdir/details.js";
import { resolvePath } from "./subdir/paths.js";
import { shellDiscovery } from "../shared/shell-commands.ts";
import {
	codeModeDiscoveryEvents,
	type DiscoveryEvent,
} from "./subdir/tool-events.js";

const DEVELOPER_CUSTOM_MESSAGE_CHANNEL =
	"@howaboua/pi-codex-conversion.developer-custom-message/v1";

interface ContextDeliveryRequest {
	protocol: 1;
	content: string;
	message: {
		customType: "subdir-agents-context";
		content: string;
		display: true;
		details: Record<string, unknown>;
	};
	options: { deliverAs: "steer" };
	outcome?:
		| { ok: true }
		| { ok: false; reason: "unavailable" | "delivery"; error: string };
}

const READ_ONLY_DISCOVERY_TOOLS = new Set(["read", "grep", "find", "ls"]);

export function registerSubdirContextAutoload(pi: ExtensionAPI): void {
	let fingerprints = new Map<string, string>();
	const dirProbeCache = new DirProbeCache();
	let currentCwd = "";
	const promptFiles = new Set<string>();

	function relativePath(absolutePath: string): string {
		const relative = currentCwd
			? path.relative(currentCwd, absolutePath)
			: absolutePath;
		return (relative || absolutePath).replaceAll("\\", "/");
	}

	function restoreSession(ctx: ExtensionContext): void {
		currentCwd = resolvePath(ctx.cwd, process.cwd());
		fingerprints = collectBranchFingerprints(ctx, currentCwd);
		dirProbeCache.clear();
	}

	function targetsForEvent(
		event: DiscoveryEvent,
		knownFiles?: Set<string>,
	): string[] {
		const isRead = event.toolName === "read";
		const isPathDiscoveryTool = ["grep", "find", "ls"].includes(event.toolName);
		const workdir = ["workdir", "cwd", "working_directory"]
			.map((key) => event.input[key])
			.find((value): value is string => typeof value === "string");
		const eventCwd =
			workdir !== undefined ? resolvePath(workdir, currentCwd) : currentCwd;
		if (isRead || isPathDiscoveryTool) {
			const value = event.input["path"];
			const base =
				typeof value === "string" && value
					? resolvePath(value, eventCwd)
					: eventCwd;
			return event.toolName === "grep"
				? [base, ...pathsFromToolText(event.content, base, knownFiles)]
				: [base];
		}
		if (!["bash", "exec", "exec_command", "shell"].includes(event.toolName))
			return [];
		const command =
			typeof event.input["command"] === "string"
				? event.input["command"]
				: event.input["cmd"];
		if (typeof command !== "string") return [];
		const { targets, searchBase } = shellDiscovery(command, eventCwd);
		const paths = Array.from(targets, (target) =>
			resolvePath(target, eventCwd),
		).filter(fs.existsSync);
		if (searchBase)
			paths.push(...pathsFromToolText(event.content, searchBase, knownFiles));
		return paths;
	}

	function pathsFromToolText(
		content: Array<{ type: string; text?: string }>,
		base: string,
		knownFiles?: Set<string>,
	): string[] {
		const maxLines = 250;
		const seenRaw = new Set<string>();
		const seenResolved = new Set<string>();
		const results: string[] = [];
		for (const item of content) {
			if (item.type !== "text" || !item.text) continue;
			const lines = item.text.split(/\r?\n/, maxLines);
			for (const rawLine of lines) {
				const candidate = outputPathCandidate(rawLine.trim());
				if (!candidate || !looksPathLike(candidate)) continue;
				if (seenRaw.has(candidate)) continue;
				seenRaw.add(candidate);
				const resolved = resolvePath(candidate, base);
				if (seenResolved.has(resolved)) continue;
				seenResolved.add(resolved);
				try {
					if (fs.statSync(resolved).isFile()) {
						results.push(resolved);
						knownFiles?.add(resolved);
					}
				} catch {
					// Ignore non-existent or inaccessible paths.
				}
			}
		}
		return results;
	}

	function outputPathCandidate(line: string): string {
		// Bare names can come from listings piped through grep, not file content.
		const start = /^[A-Za-z]:[\\/]/.test(line) ? 2 : 0;
		const separator = line.indexOf(":", start);
		return separator > start ? line.slice(0, separator) : "";
	}

	function looksPathLike(value: string): boolean {
		return Boolean(value) && !value.includes("\0") && !value.startsWith("<");
	}

	function agentsForTargets(
		targets: string[],
		knownFiles?: ReadonlySet<string>,
	): Map<string, string> {
		const paths = new Map<string, string>();
		const seenTargets = new Set<string>();
		const seenStartDirs = new Set<string>();
		for (const target of targets) {
			if (seenTargets.has(target)) continue;
			seenTargets.add(target);
			let startDir: string;
			if (path.basename(target) === "AGENTS.md") {
				// Naming it usually shows it. Only what is above it is still missing.
				const own = path.dirname(target);
				if (dirProbeCache.probe(own, Date.now()).hasGit) continue;
				startDir = path.dirname(own);
			} else if (knownFiles?.has(target)) {
				startDir = path.dirname(target);
			} else {
				try {
					const stat = fs.statSync(target, { throwIfNoEntry: false });
					startDir = stat?.isDirectory() ? target : path.dirname(target);
				} catch {
					continue;
				}
			}
			if (seenStartDirs.has(startDir)) continue;
			seenStartDirs.add(startDir);
			for (const file of findAgentsFilesFromStartDir(startDir, dirProbeCache)) {
				const absolute = resolvePath(file, currentCwd);
				if (!promptFiles.has(absolute) && !paths.has(absolute))
					paths.set(absolute, file);
			}
		}
		return paths;
	}

	async function readAppendixFiles(agentFiles: ReadonlyMap<string, string>) {
		const loadedNow: string[] = [];
		const appendixFiles: Array<{
			absolute: string;
			path: string;
			content: string;
			sha256: string;
		}> = [];
		const failedFiles: Array<{ agentsPath: string; error: Error }> = [];

		for (const [absolute, agentsPath] of agentFiles) {
			try {
				const previous = fingerprints.get(absolute);
				const content = await fs.promises.readFile(absolute, "utf-8");
				const sha256 = fingerprint(content);
				if (previous === sha256) continue;
				const rel = relativePath(agentsPath);
				appendixFiles.push({
					absolute,
					path: rel,
					content,
					sha256,
				});
				if (!previous) loadedNow.push(rel);
			} catch (error) {
				if (error instanceof Error) failedFiles.push({ agentsPath, error });
			}
		}

		return { appendixFiles, failedFiles, loadedNow };
	}

	function notifyLoaded(ctx: ExtensionContext, loadedNow: string[]): void {
		if (!loadedNow.length || !ctx.hasUI) return;
		const label =
			loadedNow.length === 1
				? `Loaded AGENTS.md context: ${loadedNow[0]}`
				: `Loaded AGENTS.md context (${loadedNow.length} files)`;
		ctx.ui.notify(label, "info");
	}

	const handleSessionChange = (
		_event: unknown,
		ctx: ExtensionContext,
	): void => {
		restoreSession(ctx);
	};

	pi.on("session_start", handleSessionChange);
	pi.on("session_tree", handleSessionChange);
	pi.on("before_agent_start", (event, ctx) => {
		promptFiles.clear();
		for (const file of event.systemPromptOptions.contextFiles)
			promptFiles.add(resolvePath(file.path, ctx.cwd));
	});

	pi.on("tool_result", async (event, ctx) => {
		if (!currentCwd) restoreSession(ctx);
		if (!READ_ONLY_DISCOVERY_TOOLS.has(event.toolName)) {
			dirProbeCache.clear();
		}

		// Guidance the read itself showed. The files above it still follow.
		const read: ContextFingerprint[] = [];
		// A native read exposes its result directly. A Code trace does not
		// prove the cell printed the file, and a partial read is not delivery.
		if (!event.isError && event.toolName === "read") {
			const [target] = targetsForEvent(event);
			const [item] = event.content;
			const inputPath = event.input["path"];
			const requested =
				typeof inputPath === "string"
					? path.resolve(currentCwd, inputPath.replace(/^@/, ""))
					: "";
			const guidance =
				path.basename(requested) === "AGENTS.md" ? requested : target;
			if (
				target &&
				guidance &&
				!promptFiles.has(target) &&
				path.basename(guidance) === "AGENTS.md" &&
				event.content.length === 1 &&
				item?.type === "text"
			) {
				const content = await fs.promises
					.readFile(target, "utf8")
					.catch(() => undefined);
				if (content !== undefined && content === item.text) {
					const sha256 = fingerprint(content);
					fingerprints.set(target, sha256);
					read.push({ path: relativePath(guidance), sha256 });
				}
			}
		}

		const readDetails = read.length
			? { details: mergePersistedContextDetails(event.details, read) }
			: undefined;
		const discoveryEvents = codeModeDiscoveryEvents(event);
		if (event.isError) discoveryEvents.shift();
		const knownFiles = new Set<string>();
		const targets = discoveryEvents.flatMap((item) =>
			targetsForEvent(item, knownFiles),
		);
		if (!targets.length) return readDetails;

		const agentFiles = agentsForTargets(targets, knownFiles);
		if (!agentFiles.size) return readDetails;

		const result = await readAppendixFiles(agentFiles);
		if (ctx.hasUI) {
			for (const failed of result.failedFiles) {
				ctx.ui.notify(
					`Failed to load ${failed.agentsPath}: ${failed.error.message}`,
					"warning",
				);
			}
		}

		if (!result.appendixFiles.length) return readDetails;
		const receipts = result.appendixFiles.map(({ path, sha256 }) => ({
			path,
			sha256,
		}));
		const content = appendAgentsContext([], result.appendixFiles)
			.map((item) => item.text)
			.join("\n");
		const request: ContextDeliveryRequest = {
			protocol: 1,
			content,
			message: {
				customType: "subdir-agents-context",
				content,
				display: true,
				details: mergePersistedContextDetails(undefined, receipts),
			},
			options: { deliverAs: "steer" },
		};
		pi.events.emit(DEVELOPER_CUSTOM_MESSAGE_CHANNEL, request);
		if (request.outcome?.ok === false && request.outcome.reason === "delivery")
			throw new Error(request.outcome.error);

		// Commit only after delivery; failed sends must remain retryable.
		for (const { absolute, sha256 } of result.appendixFiles)
			fingerprints.set(absolute, sha256);
		if (request.outcome?.ok === true) return readDetails;
		notifyLoaded(ctx, result.loadedNow);
		return {
			content: appendAgentsContext(event.content, result.appendixFiles),
			details: mergePersistedContextDetails(event.details, [
				...read,
				...receipts,
			]),
		};
	});
}
