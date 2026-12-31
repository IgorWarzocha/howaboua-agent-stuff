import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, resolve } from "node:path";

import type { AgentProfile } from "./profiles.js";

export type HarnessKind = AgentProfile["harness"];
export type ExternalHarnessKind = Exclude<HarnessKind, "pi">;

export type ResolvedHarness = {
	env?: Record<string, string | null>;
} & (
	| { kind: "agy"; command: string[]; model: string; effort: string }
	| { kind: "claude"; command: string[]; sessionId: string }
);

export interface RemoteHubConfig {
	url?: string;
	hubId?: string;
	boardId?: string;
	proof?: string;
	allowLoopback?: boolean;
}

export type LocalHubEnvConfig =
	| {
			mode: "http";
			url?: string;
			hubId?: string;
			boardId?: string;
			proof?: string;
			allowLoopback?: boolean;
	  }
	| { mode: "local"; archivePath: string };

function isLoopbackHostname(hostname: string): boolean {
	const raw = hostname.trim().toLowerCase();
	const unbracketed =
		raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
	const normalized = unbracketed.replace(/\.+$/, "");
	return (
		normalized === "localhost" ||
		normalized.endsWith(".localhost") ||
		normalized === "127.0.0.1" ||
		/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized) ||
		normalized === "::1" ||
		normalized === "0.0.0.0" ||
		normalized === "::" ||
		/^::ffff:(?:7f[0-9a-f]{2}:[0-9a-f]{1,4}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0+:0+|0\.0\.0\.0)$/.test(
			normalized,
		)
	);
}

export function validateHubUrl(rawUrl: string, allowLoopback: boolean): string {
	if (!rawUrl.trim()) {
		throw new Error(
			allowLoopback
				? "Agent Comms Hub URL must be non-empty."
				: "Remote external workers require an Agent Comms Hub server URL. Enable server Board mode and configure a reachable Hub URL (e.g. Tailscale/LAN URL via agent-comms setup or AGENT_COMMS_URL).",
		);
	}
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		throw new Error(
			allowLoopback
				? "Invalid Agent Comms Hub URL."
				: "Invalid Agent Comms Hub URL for remote worker.",
		);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(
			"Agent Comms Hub URL must use http:// or https:// (got " +
				parsed.protocol +
				")",
		);
	}
	if (parsed.username || parsed.password) {
		throw new Error(
			"Agent Comms Hub URL must not contain embedded credentials.",
		);
	}
	if (parsed.search || parsed.hash) {
		throw new Error(
			"Agent Comms Hub URL must not contain query parameters or fragments.",
		);
	}
	if (!allowLoopback && isLoopbackHostname(parsed.hostname)) {
		throw new Error(
			"Remote external workers cannot reach a loopback Agent Comms Hub URL (" +
				parsed.origin +
				"). Configure a non-loopback Hub URL reachable from the remote host, or configure a matching hubId route in the target host's client.json when using a tunnel.",
		);
	}
	const pathname = parsed.pathname.replace(/\/+$/, "");
	return parsed.origin + pathname;
}

export function validateRemoteHubConfig(
	config: RemoteHubConfig | undefined,
): RemoteHubConfig {
	const allowLoopback = config?.allowLoopback === true;
	const hubId = config?.hubId?.trim() || undefined;
	const boardId = config?.boardId?.trim() || undefined;
	const proof = config?.proof?.trim() || undefined;
	const rawUrl = config?.url?.trim() ?? "";
	if (!rawUrl) {
		if (!hubId) {
			throw new Error(
				"Remote external workers require an Agent Comms Hub ID (matching a hubId route in the target host's client.json).",
			);
		}
		return {
			hubId,
			...(boardId ? { boardId } : {}),
			...(proof ? { proof } : {}),
			...(allowLoopback ? { allowLoopback: true } : {}),
		};
	}
	const url = validateHubUrl(rawUrl, allowLoopback);
	return {
		url,
		...(hubId ? { hubId } : {}),
		...(boardId ? { boardId } : {}),
		...(proof ? { proof } : {}),
		...(allowLoopback ? { allowLoopback: true } : {}),
	};
}

function buildWorkerHubEnv(
	hub: LocalHubEnvConfig,
	harness: ExternalHarnessKind,
	allowLoopback: boolean,
): Record<string, string | null> {
	if (hub.mode === "local") {
		return {
			AGENT_COMMS_ARCHIVE: hub.archivePath,
			AGENT_COMMS_URL: null,
			AGENT_COMMS_TOKEN: null,
			AGENT_COMMS_WORKER_ID: null,
			AGENT_COMMS_HUB_ID: null,
			AGENT_COMMS_PROOF: null,
			AGENT_COMMS_BOARD_ID: "",
		};
	}
	// Shared `agy server` daemons inherit one env across all TUIs; AGY receives
	// per-worker routing and proof in <herdr_coordination> instead.
	if (harness === "agy") {
		return {
			AGENT_COMMS_URL: null,
			AGENT_COMMS_TOKEN: null,
			AGENT_COMMS_WORKER_ID: null,
			AGENT_COMMS_HUB_ID: null,
			AGENT_COMMS_PROOF: null,
			AGENT_COMMS_BOARD_ID: "",
			AGENT_COMMS_ARCHIVE: null,
		};
	}
	const normalizedUrl = hub.url?.trim()
		? validateHubUrl(hub.url, allowLoopback)
		: null;
	const hubId = hub.hubId?.trim() || null;
	if (!normalizedUrl && !hubId) {
		throw new Error(
			"HTTP worker environment requires either a Hub URL or a Hub ID.",
		);
	}
	return {
		AGENT_COMMS_URL: normalizedUrl,
		AGENT_COMMS_HUB_ID: hubId,
		AGENT_COMMS_PROOF: hub.proof?.trim() || null,
		// Clear any ambient env token so credentials come strictly from matching host client.json.
		AGENT_COMMS_TOKEN: null,
		AGENT_COMMS_WORKER_ID: null,
		// Explicit empty string selects the Hub default board without inheriting a mismatched saved boardId.
		AGENT_COMMS_BOARD_ID: hub.boardId?.trim() || "",
		AGENT_COMMS_ARCHIVE: null,
	};
}

/**
 * Resolve an external harness command for a remote Rex host.
 * Uses bare remote-safe executables (resolved via remote login shell PATH),
 * never embeds local filesystem paths or local hook scripts, and passes only
 * non-secret Hub routing environment variables.
 */
export function resolveRemoteHarness(
	profile: AgentProfile,
	remoteCwd: string,
	hub: RemoteHubConfig,
	claudeSessionId?: string,
): ResolvedHarness {
	if (profile.harness === "pi") throw new Error("Expected an external profile");
	const validatedHub = validateRemoteHubConfig(hub);
	const env = buildWorkerHubEnv(
		{ mode: "http", ...validatedHub },
		profile.harness,
		validatedHub.allowLoopback === true,
	);
	const { model: id, thinking: level } = profile;
	const explicitCwd = remoteCwd && remoteCwd !== "~" ? remoteCwd : undefined;
	if (profile.harness === "agy") {
		const resolved = resolveAgyModel(id, level);
		const command = [
			"agy",
			"--model",
			resolved.model,
			"--effort",
			resolved.effort,
			...(explicitCwd ? ["--add-dir", explicitCwd] : []),
		];
		return {
			kind: "agy",
			command,
			model: resolved.model,
			effort: resolved.effort,
			env,
		};
	}
	validateExternalHarnessTarget("claude", id, level);
	const sessionId = claudeSessionId ?? crypto.randomUUID();
	const command = [
		"claude",
		"--session-id",
		sessionId,
		"--model",
		id,
		"--effort",
		level,
		"--settings",
		JSON.stringify({
			// Suggested text is indistinguishable from a draft in plain terminal captures.
			promptSuggestionEnabled: false,
		}),
	];
	return { kind: "claude", command, sessionId, env };
}

const THINKING = new Set(["low", "medium", "high", "xhigh"]);
const AGY_MODEL_PATTERN =
	/^(?:[a-z0-9][a-z0-9._-]{0,63}\/)?(gemini-(?:4-(?:neon|hydrogen|carbon)|helium))$/;
const AGY_EFFORT_SUFFIX = /-(low|medium|high|xhigh)$/;

function resolveAgyModel(
	model: string,
	thinking: string,
): { model: string; effort: string } {
	const trimmed = model.trim();
	const suffix = trimmed.match(AGY_EFFORT_SUFFIX)?.[1];
	if (suffix && suffix !== thinking) {
		throw new Error(
			"Conflicting Antigravity effort: " +
				model +
				" specifies " +
				suffix +
				", not " +
				thinking,
		);
	}
	if (!THINKING.has(thinking)) {
		throw new Error("Unsupported Antigravity effort: " + thinking);
	}
	const base = suffix ? trimmed.slice(0, -(suffix.length + 1)) : trimmed;
	const match = AGY_MODEL_PATTERN.exec(base);
	if (!match) {
		throw new Error("Unsupported Antigravity model: " + model);
	}
	const bareModel = match[1];
	if (bareModel === "gemini-4-carbon" && thinking === "xhigh") {
		throw new Error(
			"Unsupported Antigravity model or effort: " + base + "-" + thinking,
		);
	}
	return { model: base, effort: thinking };
}

export function validateExternalHarnessTarget(
	harness: ExternalHarnessKind,
	model: string,
	thinking: string,
): void {
	if (harness === "agy") {
		resolveAgyModel(model, thinking);
		return;
	}
	if (!model.trim()) {
		throw new Error("Unsupported Claude model: empty model");
	}
	if (!THINKING.has(thinking) && thinking !== "max") {
		throw new Error("Unsupported Claude effort: " + thinking);
	}
}

export async function resolveHarness(
	profile: AgentProfile,
	cwd: string,
	hub: LocalHubEnvConfig,
	claudeSessionId?: string,
): Promise<ResolvedHarness> {
	if (profile.harness === "pi") throw new Error("Expected an external profile");
	const env = buildWorkerHubEnv(hub, profile.harness, true);
	const { model: id, thinking: level } = profile;
	if (profile.harness === "agy") {
		const resolved = resolveAgyModel(id, level);
		const command = [
			await commandOnPath("agy", cwd),
			"--model",
			resolved.model,
			"--effort",
			resolved.effort,
			"--add-dir",
			cwd,
		];
		return {
			kind: "agy",
			command,
			model: resolved.model,
			effort: resolved.effort,
			env,
		};
	}
	validateExternalHarnessTarget("claude", id, level);
	const sessionId = claudeSessionId ?? crypto.randomUUID();
	const command = [
		await commandOnPath("claude", cwd),
		"--session-id",
		sessionId,
		"--model",
		id,
		"--effort",
		level,
		"--settings",
		JSON.stringify({
			// Suggested text is indistinguishable from a draft in plain terminal captures.
			promptSuggestionEnabled: false,
		}),
	];
	return { kind: "claude", command, sessionId, env };
}

async function commandOnPath(name: string, cwd: string): Promise<string> {
	for (const directory of (process.env["PATH"] || "").split(delimiter)) {
		const path = resolve(cwd, directory || ".", name);
		try {
			if (!(await stat(path)).isFile()) continue;
			await access(path, constants.X_OK);
			return path;
		} catch (error) {
			if (
				!error ||
				typeof error !== "object" ||
				!("code" in error) ||
				!["ENOENT", "EACCES", "ENOTDIR"].includes(String(error.code))
			)
				throw error;
		}
	}
	throw new Error(
		name +
			" is not on PATH. Install that subscription CLI before spawning this model.",
	);
}
