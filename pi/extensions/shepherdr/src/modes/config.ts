import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HarnessKind } from "../harness.js";

type ThinkingLevel =
	| "off"
	| "minimal"
	| "low"
	| "medium"
	| "high"
	| "xhigh"
	| "max";

const THINKING_LEVELS = new Set<ThinkingLevel>([
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
]);

const MODE_NAME = /^[a-z][a-z0-9_-]{0,31}$/i;
const RESERVED_MODE_NAMES = new Set(["off", "status"]);
const ALIAS_NAME = /^[a-z][a-z0-9_-]{0,31}$/i;
const MIN_CONTEXT_WINDOW = 128_000;
const HARNESS_WILDCARDS = new Set(["pi/*", "agy/*", "claude/*"]);

export function modeTargetHarness(
	target: Pick<ModeTarget, "provider">,
): HarnessKind {
	if (target.provider === "agy" || target.provider === "claude") {
		return target.provider;
	}
	return "pi";
}

export function rejectExternalHarness(target: ModeTarget, label: string): void {
	const harness = modeTargetHarness(target);
	if (harness !== "pi") {
		throw new Error(
			`${label} cannot use external harness ${JSON.stringify(harness)}; external harness targets (agy/..., claude/...) are only supported in profiles`,
		);
	}
}

export interface ModeTarget {
	provider: string;
	model: string;
	reasoning: ThinkingLevel;
	contextWindow?: number;
}

export interface ModeDefinition {
	description?: string;
	all?: ModeTarget;
	main?: ModeTarget;
	profiles?: Record<string, ModeTarget>;
	roles?: Record<string, ModeTarget>;
}

export interface ModesConfig {
	providers: Record<string, string>;
	modes: Record<string, ModeDefinition>;
}

export function shepherdrAgentDir(agentDir?: string): string {
	return (
		agentDir ??
		process.env["PI_CODING_AGENT_DIR"] ??
		join(homedir(), ".pi", "agent")
	);
}

export function modesConfigPath(agentDir?: string): string {
	return join(shepherdrAgentDir(agentDir), "shepherdr", "modes.json");
}

export function activeModeStatePath(agentDir?: string): string {
	return join(shepherdrAgentDir(agentDir), "shepherdr", "active-mode.json");
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown, label: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`${label} must be a non-empty string`);
	}
	return value.trim();
}

function parseReasoning(value: unknown, label: string): ThinkingLevel {
	const raw = nonEmptyString(value, label).toLowerCase();
	if (!THINKING_LEVELS.has(raw as ThinkingLevel)) {
		throw new Error(
			`${label} must be one of ${[...THINKING_LEVELS].join(", ")}`,
		);
	}
	return raw as ThinkingLevel;
}

function parseTargetString(raw: string, label: string): ModeTarget {
	const trimmed = raw.trim();
	const colon = trimmed.lastIndexOf(":");
	if (colon <= 0 || colon === trimmed.length - 1) {
		throw new Error(`${label} must use "provider/model:reasoning" format`);
	}
	const modelSpec = trimmed.slice(0, colon);
	const reasoning = parseReasoning(
		trimmed.slice(colon + 1),
		`${label}.reasoning`,
	);
	const slash = modelSpec.indexOf("/");
	if (slash <= 0 || slash === modelSpec.length - 1) {
		throw new Error(`${label} must use "provider/model:reasoning" format`);
	}
	const provider = modelSpec.slice(0, slash).trim();
	const model = modelSpec.slice(slash + 1).trim();
	if (!provider || !model) {
		throw new Error(`${label} must use "provider/model:reasoning" format`);
	}
	return { provider, model, reasoning };
}

function parseTarget(value: unknown, label: string): ModeTarget {
	if (typeof value === "string") return parseTargetString(value, label);
	if (!isObject(value)) {
		throw new Error(
			`${label} must be a "provider/model:reasoning" string or object`,
		);
	}
	const target: ModeTarget = {
		provider: nonEmptyString(value["provider"], `${label}.provider`),
		model: nonEmptyString(value["model"], `${label}.model`),
		reasoning: parseReasoning(value["reasoning"], `${label}.reasoning`),
	};
	if (value["contextWindow"] !== undefined) {
		const cw = value["contextWindow"];
		if (
			typeof cw !== "number" ||
			!Number.isSafeInteger(cw) ||
			cw < MIN_CONTEXT_WINDOW
		) {
			throw new Error(
				`${label}.contextWindow must be an integer >= ${MIN_CONTEXT_WINDOW}`,
			);
		}
		target.contextWindow = cw;
	}
	return target;
}

function parseTargetMap(
	value: unknown,
	label: string,
	options: {
		allowContextWindow?: boolean;
		allowExternal?: boolean;
	} = {},
): Record<string, ModeTarget> {
	if (!isObject(value)) {
		throw new Error(`${label} must be an object`);
	}
	const allowExternal = options.allowExternal === true;
	const entries: [string, ModeTarget][] = [];
	for (const [key, entry] of Object.entries(value)) {
		const trimmed = key.trim();
		if (!trimmed) throw new Error(`${label} contains an empty key`);
		if (
			trimmed.endsWith("/*") &&
			(!allowExternal || !HARNESS_WILDCARDS.has(trimmed))
		) {
			throw new Error(
				allowExternal
					? `invalid harness wildcard ${JSON.stringify(trimmed)} in ${label}; expected pi/*, agy/*, or claude/*`
					: `wildcard key ${JSON.stringify(trimmed)} is not supported in ${label}`,
			);
		}
		const target = parseTarget(entry, `${label}.${trimmed}`);
		if (!allowExternal) {
			rejectExternalHarness(target, `${label}.${trimmed}`);
		}
		if (
			options.allowContextWindow === false &&
			target.contextWindow !== undefined
		) {
			throw new Error(
				`${label}.${trimmed}.contextWindow is not supported for spawned profiles; set contextWindow on main or roles instead`,
			);
		}
		entries.push([trimmed, target]);
	}
	return Object.fromEntries(entries);
}

function parseModeDefinition(value: unknown, name: string): ModeDefinition {
	if (!isObject(value)) {
		throw new Error(`modes.${name} must be an object`);
	}
	const mode: ModeDefinition = {};
	if (value["description"] !== undefined) {
		mode.description = nonEmptyString(
			value["description"],
			`modes.${name}.description`,
		);
	}
	if (value["all"] !== undefined) {
		const allTarget = parseTarget(value["all"], `modes.${name}.all`);
		rejectExternalHarness(allTarget, `modes.${name}.all`);
		if (allTarget.contextWindow !== undefined) {
			throw new Error(
				`modes.${name}.all.contextWindow is not supported because all applies to spawned profiles; set contextWindow on main or roles instead`,
			);
		}
		mode.all = allTarget;
	}
	if (value["main"] !== undefined) {
		const mainTarget = parseTarget(value["main"], `modes.${name}.main`);
		rejectExternalHarness(mainTarget, `modes.${name}.main`);
		mode.main = mainTarget;
	}
	if (value["profiles"] !== undefined) {
		mode.profiles = parseTargetMap(
			value["profiles"],
			`modes.${name}.profiles`,
			{
				allowContextWindow: false,
				allowExternal: true,
			},
		);
	}
	if (value["roles"] !== undefined) {
		mode.roles = parseTargetMap(value["roles"], `modes.${name}.roles`);
	}
	if (!mode.all && !mode.main && !mode.profiles && !mode.roles) {
		throw new Error(
			`modes.${name} must define at least one of all, main, profiles, or roles`,
		);
	}
	return mode;
}

function parseModesConfig(value: unknown): ModesConfig {
	if (!isObject(value)) {
		throw new Error("modes.json must contain a JSON object");
	}
	const providers: Record<string, string> = {};
	if (value["providers"] !== undefined) {
		if (!isObject(value["providers"])) {
			throw new Error("providers must be an object");
		}
		for (const [alias, provider] of Object.entries(value["providers"])) {
			if (!ALIAS_NAME.test(alias)) {
				throw new Error(`invalid provider alias ${JSON.stringify(alias)}`);
			}
			providers[alias.toLowerCase()] = nonEmptyString(
				provider,
				`providers.${alias}`,
			);
		}
	}
	const rawModes = value["modes"];
	if (!isObject(rawModes)) {
		throw new Error("modes.json must contain a modes object");
	}
	const modes: Record<string, ModeDefinition> = {};
	for (const [rawName, rawMode] of Object.entries(rawModes)) {
		if (!MODE_NAME.test(rawName)) {
			throw new Error(`invalid mode name ${JSON.stringify(rawName)}`);
		}
		const name = rawName.toLowerCase();
		if (RESERVED_MODE_NAMES.has(name)) {
			throw new Error(`mode name ${JSON.stringify(name)} is reserved`);
		}
		if (name in modes) {
			throw new Error(`duplicate mode name ${JSON.stringify(name)}`);
		}
		modes[name] = parseModeDefinition(rawMode, name);
	}
	return { providers, modes };
}

export function readModesConfig(agentDir?: string): ModesConfig | undefined {
	const path = modesConfigPath(agentDir);
	if (!existsSync(path)) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
	} catch (error) {
		throw new Error(
			`invalid ${path}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	return parseModesConfig(parsed);
}

export function resolveModeTarget(
	target: ModeTarget,
	providers: Record<string, string>,
	overrides: Record<string, string> = {},
): ModeTarget {
	if (!target.provider.startsWith("$")) return { ...target };
	const alias = target.provider.slice(1).toLowerCase();
	const resolved = overrides[alias] ?? providers[alias];
	if (!resolved) {
		throw new Error(
			`unknown provider alias ${JSON.stringify(target.provider)}`,
		);
	}
	return {
		...target,
		provider: resolved,
	};
}

export function resolveMainTarget(
	mode: ModeDefinition,
	providers: Record<string, string>,
	overrides: Record<string, string> = {},
): ModeTarget | undefined {
	const target = mode.main ?? mode.all;
	if (!target) return undefined;
	const resolved = resolveModeTarget(target, providers, overrides);
	rejectExternalHarness(resolved, mode.main ? "mode.main" : "mode.all");
	return resolved;
}

export function resolveProfileTarget(
	mode: ModeDefinition,
	profile: { name: string; harness: HarnessKind },
	providers: Record<string, string>,
	overrides: Record<string, string> = {},
): ModeTarget | undefined {
	const explicit =
		mode.profiles?.[profile.name] ??
		mode.profiles?.[`${profile.harness}/*`] ??
		mode.profiles?.["*"];
	if (explicit) return resolveModeTarget(explicit, providers, overrides);
	if (!mode.all) return undefined;
	const resolved = resolveModeTarget(mode.all, providers, overrides);
	rejectExternalHarness(resolved, "mode.all");
	return resolved;
}

export function resolveRoleTarget(
	mode: ModeDefinition,
	roleId: string,
	providers: Record<string, string>,
	overrides: Record<string, string> = {},
): ModeTarget | undefined {
	const target = mode.roles?.[roleId] ?? mode.roles?.["*"] ?? mode.all;
	if (!target) return undefined;
	const resolved = resolveModeTarget(target, providers, overrides);
	rejectExternalHarness(resolved, `mode.roles.${roleId}`);
	return resolved;
}

export function modeProviderAliases(mode: ModeDefinition): string[] {
	const aliases = new Set<string>();
	const collect = (target: ModeTarget | undefined) => {
		if (target?.provider.startsWith("$")) {
			aliases.add(target.provider.slice(1).toLowerCase());
		}
	};
	collect(mode.all);
	collect(mode.main);
	for (const target of Object.values(mode.profiles ?? {})) collect(target);
	for (const target of Object.values(mode.roles ?? {})) collect(target);
	return [...aliases].sort();
}
