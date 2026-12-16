import { spawn, type ChildProcessByStdio } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./review.js";

const BASENAME = "pi-codex-guardian.json";
type Rule = {
	tool: string;
	args: Record<string, string>;
	action: "review" | "block";
};
export type ScopePolicy =
	| {
			valid: true;
			rules: Rule[];
			source: "none" | "global" | "repo" | "global + repo";
			repoLoaded: boolean;
			cwd: string;
	  }
	| { valid: false; error: string };

function readRules(path: string): Rule[] | undefined {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		if (isRecord(error) && error["code"] === "ENOENT") return;
		throw new Error(`Cannot read ${path}`);
	}
	if (Buffer.byteLength(text, "utf8") > 64 * 1024)
		throw new Error(`${path} exceeds 64 KiB`);
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error(`Invalid JSON in ${path}`);
	}
	if (
		!isRecord(value) ||
		Object.keys(value).some((key) => key !== "rules") ||
		!Array.isArray(value["rules"]) ||
		value["rules"].length > 256
	)
		throw new Error(
			`${path} must contain rules, an array of at most 256 tool rules`,
		);
	return value["rules"].map((rule, index) => {
		const invalid = () =>
			new Error(
				`${path} rule ${index + 1}: expected exact tool, optional args regex strings, and action review or block`,
			);
		if (
			!isRecord(rule) ||
			Object.keys(rule).some(
				(key) => !["tool", "args", "action"].includes(key),
			) ||
			typeof rule["tool"] !== "string" ||
			!rule["tool"].length ||
			(rule["action"] !== "review" && rule["action"] !== "block") ||
			(Object.hasOwn(rule, "args") && !isRecord(rule["args"]))
		)
			throw invalid();
		const args: Record<string, string> = {};
		for (const [key, pattern] of Object.entries(
			isRecord(rule["args"]) ? rule["args"] : {},
		)) {
			if (typeof pattern !== "string" || pattern.length > 4096) throw invalid();
			try {
				new RegExp(pattern);
			} catch {
				throw new Error(`${path} rule ${index + 1}: invalid argument regex`);
			}
			Object.defineProperty(args, key, { value: pattern, enumerable: true });
		}
		return { tool: rule["tool"], args, action: rule["action"] };
	});
}

/** Snapshot only at session start or explicit user reload, never from a tool call. */
export function loadScope(cwd: string, projectTrusted: boolean): ScopePolicy {
	try {
		const global = readRules(join(getAgentDir(), BASENAME));
		const repo = projectTrusted
			? readRules(join(cwd, ".pi", BASENAME))
			: undefined;
		return {
			valid: true,
			rules: [...(global ?? []), ...(repo ?? [])],
			source:
				global !== undefined
					? repo !== undefined
						? "global + repo"
						: "global"
					: repo !== undefined
						? "repo"
						: "none",
			repoLoaded: repo !== undefined,
			cwd,
		};
	} catch (error) {
		return {
			valid: false,
			error: error instanceof Error ? error.message : "Rule policy unavailable",
		};
	}
}

// Configured regexes can backtrack catastrophically on model-controlled strings.
// Node owns regex evaluation even when Pi runs on Bun, whose workers lack heap limits.
// A persistent isolated child bounds CPU and isolates memory without per-call cold start;
// timeout, abort, or crash kills and respawns it on demand.
const MATCH_PROCESS = `
const readline = require("node:readline");
const compiled = new Map();
function getRegex(pattern) {
	let regex = compiled.get(pattern);
	if (!regex) {
		if (compiled.size >= 512) compiled.clear();
		regex = new RegExp(pattern);
		compiled.set(pattern, regex);
	}
	return regex;
}
const rl = readline.createInterface({
	input: process.stdin,
	crlfDelay: Infinity,
});
rl.on("line", (line) => {
	if (!line) return;
	const { id, rules } = JSON.parse(line);
	let decision = "pass";
	for (const rule of rules) {
		if (!rule.args.every(([pattern, value]) => getRegex(pattern).test(value))) continue;
		if (rule.action === "block") { decision = "block"; break; }
		decision = "review";
	}
	process.stdout.write(JSON.stringify({ id, decision }) + "\\n");
});
`;

type CandidateRule = { action: Rule["action"]; args: [string, string][] };

type QueuedMatch = {
	candidates: CandidateRule[];
	signal: AbortSignal;
	onQueuedAbort: () => void;
	resolve: (decision: Decision) => void;
	reject: (error: Error) => void;
};

type ActiveMatch = {
	id: number;
	timer: ReturnType<typeof setTimeout>;
	signal: AbortSignal;
	onAbort: () => void;
	resolve: (decision: Decision) => void;
	reject: (error: Error) => void;
};

type MatcherChild = ChildProcessByStdio<Writable, Readable, null>;

function unrefChild(child: MatcherChild): void {
	child.unref();
	(child.stdin as { unref?: () => void }).unref?.();
	(child.stdout as { unref?: () => void }).unref?.();
}

export class ArgumentMatcher {
	private child: MatcherChild | undefined;
	private stdoutBuffer = "";
	private nextId = 1;
	private active: ActiveMatch | undefined;
	private readonly queue: QueuedMatch[] = [];
	private disposed = false;

	match(candidates: CandidateRule[], signal: AbortSignal): Promise<Decision> {
		if (this.disposed || signal.aborted) {
			return Promise.reject(new Error("Argument matching cancelled"));
		}
		return new Promise<Decision>((resolve, reject) => {
			const entry: QueuedMatch = {
				candidates,
				signal,
				onQueuedAbort: () => {
					const index = this.queue.indexOf(entry);
					if (index >= 0) {
						this.queue.splice(index, 1);
						reject(new Error("Argument matching cancelled"));
					}
				},
				resolve,
				reject,
			};
			signal.addEventListener("abort", entry.onQueuedAbort, { once: true });
			this.queue.push(entry);
			this.pump();
		});
	}

	dispose(): void {
		this.disposed = true;
		const child = this.child;
		this.child = undefined;
		this.stdoutBuffer = "";
		if (child) {
			try {
				child.kill("SIGKILL");
			} catch {
				// Ignore already-exited child.
			}
		}
		if (this.active) {
			const current = this.active;
			this.active = undefined;
			clearTimeout(current.timer);
			current.signal.removeEventListener("abort", current.onAbort);
			current.reject(new Error("Argument matching cancelled"));
		}
		while (this.queue.length > 0) {
			const pending = this.queue.shift()!;
			pending.signal.removeEventListener("abort", pending.onQueuedAbort);
			pending.reject(new Error("Argument matching cancelled"));
		}
	}

	private ensureChild(): MatcherChild {
		if (this.child) return this.child;
		const child = spawn(
			process.versions["bun"] ? "node" : process.execPath,
			["--max-old-space-size=32", "--stack-size=1024", "-e", MATCH_PROCESS],
			{
				stdio: ["pipe", "pipe", "ignore"],
				env: { ...process.env, NODE_OPTIONS: "" },
			},
		);
		this.child = child;
		this.stdoutBuffer = "";
		// Keep the idle child unreferenced; active requests already hold a ref'd
		// 1000ms timeout timer so the loop stays alive while matching.
		unrefChild(child);
		child.stdout.on("data", (chunk: Buffer) => {
			if (this.child !== child) return;
			this.stdoutBuffer += chunk.toString("utf8");
			if (!this.active || this.stdoutBuffer.length > 128) {
				this.killAndFailActive(child, new Error("Argument matching failed"));
				return;
			}
			const newline = this.stdoutBuffer.indexOf("\n");
			if (newline === -1) return;
			const line = this.stdoutBuffer.slice(0, newline);
			this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
			if (this.stdoutBuffer.length > 0) {
				this.killAndFailActive(child, new Error("Argument matching failed"));
				return;
			}
			let parsed: unknown;
			try {
				parsed = JSON.parse(line);
			} catch {
				this.killAndFailActive(child, new Error("Argument matching failed"));
				return;
			}
			const current = this.active;
			if (
				!isRecord(parsed) ||
				parsed["id"] !== current.id ||
				(parsed["decision"] !== "pass" &&
					parsed["decision"] !== "review" &&
					parsed["decision"] !== "block")
			) {
				this.killAndFailActive(child, new Error("Argument matching failed"));
				return;
			}
			this.active = undefined;
			clearTimeout(current.timer);
			current.signal.removeEventListener("abort", current.onAbort);
			current.resolve(parsed["decision"]);
			if (this.queue.length > 0) this.pump();
		});
		child.once("error", () => {
			this.killAndFailActive(
				child,
				new Error("Node argument matcher unavailable"),
			);
		});
		child.stdin.once("error", () => {
			this.killAndFailActive(child, new Error("Argument matching failed"));
		});
		child.once("close", () => {
			if (this.child !== child) return;
			this.child = undefined;
			this.stdoutBuffer = "";
			if (this.active) {
				const current = this.active;
				this.active = undefined;
				clearTimeout(current.timer);
				current.signal.removeEventListener("abort", current.onAbort);
				current.reject(new Error("Argument matching failed"));
				this.pump();
			}
		});
		return child;
	}

	private killAndFailActive(child: MatcherChild, error: Error): void {
		if (this.child !== child) return;
		this.child = undefined;
		this.stdoutBuffer = "";
		try {
			child.kill("SIGKILL");
		} catch {
			// Ignore already-exited child.
		}
		if (this.active) {
			const current = this.active;
			this.active = undefined;
			clearTimeout(current.timer);
			current.signal.removeEventListener("abort", current.onAbort);
			current.reject(error);
		}
		if (!this.disposed) this.pump();
	}

	private pump(): void {
		while (!this.active && this.queue.length > 0 && !this.disposed) {
			const next = this.queue.shift()!;
			next.signal.removeEventListener("abort", next.onQueuedAbort);
			if (next.signal.aborted) {
				next.reject(new Error("Argument matching cancelled"));
				continue;
			}
			const child = this.ensureChild();
			const id = this.nextId++;
			const onAbort = () =>
				this.killAndFailActive(child, new Error("Argument matching cancelled"));
			const timer = setTimeout(
				() =>
					this.killAndFailActive(
						child,
						new Error("Argument matching timed out"),
					),
				1000,
			);
			this.active = {
				id,
				timer,
				signal: next.signal,
				onAbort,
				resolve: next.resolve,
				reject: next.reject,
			};
			next.signal.addEventListener("abort", onAbort, { once: true });
			try {
				child.stdin.write(
					`${JSON.stringify({ id, rules: next.candidates })}\n`,
				);
			} catch {
				this.killAndFailActive(child, new Error("Argument matching failed"));
				continue;
			}
			if (next.signal.aborted) onAbort();
		}
	}
}

const defaultArgumentMatcher = new ArgumentMatcher();

export function createArgumentMatcher(): ArgumentMatcher {
	return new ArgumentMatcher();
}

export type Decision = "pass" | "review" | "block";
export function decideAction(
	tool: string,
	input: unknown,
	rules: Rule[],
	signal: AbortSignal,
	matcher: ArgumentMatcher = defaultArgumentMatcher,
): Decision | Promise<Decision> {
	const candidates: CandidateRule[] = [];
	let totalBytes = 0;
	for (const rule of rules) {
		if (rule.tool !== tool) continue;
		const predicates: [string, string][] = [];
		let matches = true;
		for (const [key, pattern] of Object.entries(rule.args)) {
			const value =
				isRecord(input) && Object.hasOwn(input, key) ? input[key] : undefined;
			if (typeof value !== "string") {
				matches = false;
				break;
			}
			predicates.push([pattern, value]);
		}
		if (!matches) continue;
		if (rule.action === "block" && !predicates.length) return "block";
		for (const [, value] of predicates)
			totalBytes += Buffer.byteLength(value, "utf8");
		candidates.push({ action: rule.action, args: predicates });
	}
	if (!candidates.length) return "pass";
	if (totalBytes > 1024 * 1024)
		throw new Error("Argument matching exceeds 1 MiB");
	if (candidates.every((rule) => !rule.args.length)) return "review";
	signal.throwIfAborted();
	return matcher.match(candidates, signal);
}
