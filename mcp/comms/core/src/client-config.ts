import { randomUUID } from "node:crypto";
import {
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
	compile,
	int,
	map,
	obj,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-schema";

export const DEFAULT_COMMS_PORT = 47985;
export const BOARD_ID_PATTERN = /^[a-zA-Z0-9_.-]+$/;
export const AUTHOR_LABEL_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function defaultCommsHome(): string {
	const home = process.env["AGENT_COMMS_HOME"];
	if (home && isAbsolute(home)) return home;
	return join(homedir(), ".agents", "howaboua-agent-comms");
}

export function agentCommsConfigPath(filename: string): string {
	return join(defaultCommsHome(), filename);
}

export function defaultBoardArchivePath(): string {
	return join(defaultCommsHome(), "board.sqlite");
}

export function defaultNotesArchivePath(): string {
	return join(defaultCommsHome(), "notes.sqlite");
}

function nonEmptyEnv(name: string): string | undefined {
	const raw = process.env[name]?.trim();
	return raw ? raw : undefined;
}

export function resolveCommsArchiveEnv(): string | undefined {
	const raw = nonEmptyEnv("AGENT_COMMS_ARCHIVE");
	return raw ? resolve(raw) : undefined;
}

export function writeAtomicJsonFile(path: string, value: unknown): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", {
			mode: 0o600,
			flag: "wx",
		});
		renameSync(temp, path);
	} finally {
		rmSync(temp, { force: true });
	}
}

export function readOptionalJsonFile(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT")
			return undefined;
		throw error;
	}
}

const ClientHubEntrySchema = obj(
	{
		hubId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		token: opt(str({ minLength: 1 })),
		boardId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		author: opt(str({ pattern: AUTHOR_LABEL_PATTERN.source })),
	},
	{ open: false },
);
export type CommsClientHubEntry = Static<typeof ClientHubEntrySchema>;

const ClientConfigFileSchema = obj(
	{
		url: opt(str({ minLength: 1 })),
		hubId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		token: opt(str({ minLength: 1 })),
		boardId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		author: opt(str({ pattern: AUTHOR_LABEL_PATTERN.source })),
		hubs: opt(map(ClientHubEntrySchema)),
	},
	{ open: false },
);
export type CommsClientFileConfig = Static<typeof ClientConfigFileSchema>;
const clientFileValidator = compile(ClientConfigFileSchema);

const ClientConfigSchema = obj(
	{
		url: str({ minLength: 1 }),
		hubId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		token: opt(str({ minLength: 1 })),
		boardId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
		author: opt(str({ pattern: AUTHOR_LABEL_PATTERN.source })),
	},
	{ open: false },
);
export type CommsClientConfig = Static<typeof ClientConfigSchema>;
const clientValidator = compile(ClientConfigSchema);

const ServerConfigSchema = obj(
	{
		archivePath: str({ minLength: 1 }),
		notesPath: opt(str({ minLength: 1 })),
		host: str({ minLength: 1 }),
		port: int({ minimum: 1, maximum: 65535 }),
		token: opt(str({ minLength: 1 })),
		defaultBoardId: opt(str({ pattern: BOARD_ID_PATTERN.source })),
	},
	{ open: false },
);
export type CommsServerConfig = Static<typeof ServerConfigSchema>;
const serverValidator = compile(ServerConfigSchema);

export function normalizeServerUrl(url: string): string {
	const parsed = new URL(url);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
		throw new Error("Comms server URL must use http:// or https://");
	return parsed.toString().replace(/\/+$/, "");
}

export function isLoopbackHost(host: string): boolean {
	return (
		host === "127.0.0.1" ||
		host === "::1" ||
		host === "localhost" ||
		host === "[::1]"
	);
}

function normalizeClientFileConfig(raw: unknown): CommsClientFileConfig {
	const parsed = clientFileValidator.validate(raw);
	if (!parsed.ok)
		throw new Error("Expected { url?, token?, boardId?, author?, hubs? }");
	const { url, hubId, token, boardId, author, hubs } = parsed.value;
	if (url === undefined) {
		if (hubId !== undefined || token !== undefined || boardId !== undefined)
			throw new Error(
				"Top-level hubId, token or boardId requires a top-level url",
			);
		if (!hubs || Object.keys(hubs).length === 0)
			throw new Error(
				"Client config must specify url or at least one entry in hubs",
			);
	}
	let normalizedHubs: Record<string, CommsClientHubEntry> | undefined;
	if (hubs !== undefined) {
		normalizedHubs = {};
		for (const [rawHubUrl, entry] of Object.entries(hubs)) {
			const normalizedHubUrl = normalizeServerUrl(rawHubUrl);
			if (Object.hasOwn(normalizedHubs, normalizedHubUrl))
				throw new Error(
					`Duplicate hub URL in client config: ${normalizedHubUrl}`,
				);
			normalizedHubs[normalizedHubUrl] = entry;
		}
	}
	return {
		...(url !== undefined ? { url: normalizeServerUrl(url) } : {}),
		...(hubId !== undefined ? { hubId } : {}),
		...(token !== undefined ? { token } : {}),
		...(boardId !== undefined ? { boardId } : {}),
		...(author !== undefined ? { author } : {}),
		...(normalizedHubs && Object.keys(normalizedHubs).length > 0
			? { hubs: normalizedHubs }
			: {}),
	};
}

export function readCommsClientFileConfig(): CommsClientFileConfig | undefined {
	const file = agentCommsConfigPath("client.json");
	try {
		const raw = readOptionalJsonFile(file);
		if (raw === undefined) return undefined;
		return normalizeClientFileConfig(raw);
	} catch (error) {
		throw new Error(
			`Cannot read Comms client config at ${file}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
}

export function readCommsClientConfig(): CommsClientConfig | undefined {
	const saved = readCommsClientFileConfig();
	if (!saved?.url) return undefined;
	return {
		url: saved.url,
		...(saved.hubId !== undefined ? { hubId: saved.hubId } : {}),
		...(saved.token !== undefined ? { token: saved.token } : {}),
		...(saved.boardId !== undefined ? { boardId: saved.boardId } : {}),
		...(saved.author !== undefined ? { author: saved.author } : {}),
	};
}

export function writeCommsClientFileConfig(
	value: CommsClientFileConfig,
): CommsClientFileConfig {
	const normalized = normalizeClientFileConfig(value);
	writeAtomicJsonFile(agentCommsConfigPath("client.json"), normalized);
	return normalized;
}

export function writeCommsClientConfig(
	value: CommsClientConfig,
): CommsClientConfig {
	const parsed = clientValidator.validate({
		...value,
		url: normalizeServerUrl(value.url),
	});
	if (!parsed.ok) throw new Error("Invalid Comms client configuration");
	writeAtomicJsonFile(agentCommsConfigPath("client.json"), parsed.value);
	return parsed.value;
}

export interface CommsClientHubSummary {
	url: string;
	hubId?: string;
	boardId?: string;
	author?: string;
	default: boolean;
	hasToken: boolean;
}

function savedEntryForUrl(
	saved: CommsClientFileConfig | undefined,
	normalizedUrl: string,
): CommsClientHubEntry | undefined {
	if (!saved) return undefined;
	const isTop = saved.url === normalizedUrl;
	const hubEntry =
		saved.hubs && Object.hasOwn(saved.hubs, normalizedUrl)
			? saved.hubs[normalizedUrl]
			: undefined;
	if (!isTop && !hubEntry) return undefined;
	const hubId = savedHubIdForUrl(saved, normalizedUrl);
	const token = isTop ? (saved.token ?? hubEntry?.token) : hubEntry?.token;
	const boardId = isTop
		? (saved.boardId ?? hubEntry?.boardId)
		: hubEntry?.boardId;
	const author = isTop ? (saved.author ?? hubEntry?.author) : hubEntry?.author;
	return {
		...(hubId !== undefined ? { hubId } : {}),
		...(token !== undefined ? { token } : {}),
		...(boardId !== undefined ? { boardId } : {}),
		...(author !== undefined ? { author } : {}),
	};
}

export function listCommsClientHubs(): CommsClientHubSummary[] {
	const saved = readCommsClientFileConfig();
	if (!saved) return [];
	const items: CommsClientHubSummary[] = [];
	if (saved.url !== undefined) {
		const entry = savedEntryForUrl(saved, saved.url);
		items.push({
			url: saved.url,
			...(entry?.hubId !== undefined ? { hubId: entry.hubId } : {}),
			...(entry?.boardId !== undefined ? { boardId: entry.boardId } : {}),
			...(entry?.author !== undefined ? { author: entry.author } : {}),
			default: true,
			hasToken: Boolean(entry?.token),
		});
	}
	if (saved.hubs) {
		for (const [hubUrl, entry] of Object.entries(saved.hubs)) {
			if (hubUrl === saved.url) continue;
			items.push({
				url: hubUrl,
				...(entry.hubId !== undefined ? { hubId: entry.hubId } : {}),
				...(entry.boardId !== undefined ? { boardId: entry.boardId } : {}),
				...(entry.author !== undefined ? { author: entry.author } : {}),
				default: false,
				hasToken: Boolean(entry.token),
			});
		}
	}
	return items;
}

export function upsertCommsClientHub(
	entry: CommsClientConfig,
	options?: { setDefault?: boolean; replaceHubIdConflict?: boolean },
): { config: CommsClientFileConfig; url: string; isDefault: boolean } {
	const normalizedUrl = normalizeServerUrl(entry.url);
	const parsed = clientValidator.validate({ ...entry, url: normalizedUrl });
	if (!parsed.ok) throw new Error("Invalid Comms client configuration");
	const value = parsed.value;
	const existing = readCommsClientFileConfig();
	let replacedUrl: string | undefined;
	if (value.hubId !== undefined && existing) {
		const existingTopUrl =
			existing.url !== undefined &&
			existing.url !== normalizedUrl &&
			savedHubIdForUrl(existing, existing.url) === value.hubId
				? existing.url
				: undefined;
		const existingHubUrl = existing.hubs
			? Object.entries(existing.hubs).find(
					([hubUrl, item]) =>
						hubUrl !== normalizedUrl && item.hubId === value.hubId,
				)?.[0]
			: undefined;
		const conflictUrl = existingTopUrl ?? existingHubUrl;
		if (conflictUrl) {
			if (!options?.replaceHubIdConflict)
				throw new Error(
					`Hub ${value.hubId} is already configured at ${conflictUrl}; remove or update that route first`,
				);
			replacedUrl = conflictUrl;
		}
	}
	const existingDefaultUrl =
		existing?.url !== undefined && existing.url !== replacedUrl
			? existing.url
			: undefined;
	const setDefault =
		options?.setDefault !== undefined
			? options.setDefault
			: existingDefaultUrl === undefined ||
				existingDefaultUrl === normalizedUrl;
	const preservedHubs: Record<string, CommsClientHubEntry> = {};
	if (existing?.hubs) {
		for (const [hubUrl, item] of Object.entries(existing.hubs)) {
			if (hubUrl === normalizedUrl || hubUrl === replacedUrl) continue;
			preservedHubs[hubUrl] = item;
		}
	}
	const hubEntry: CommsClientHubEntry = {
		...(value.hubId !== undefined ? { hubId: value.hubId } : {}),
		...(value.token !== undefined ? { token: value.token } : {}),
		...(value.boardId !== undefined ? { boardId: value.boardId } : {}),
		...(value.author !== undefined ? { author: value.author } : {}),
	};
	if (setDefault) {
		if (
			existingDefaultUrl !== undefined &&
			existingDefaultUrl !== normalizedUrl
		) {
			const previousTop = savedEntryForUrl(existing, existingDefaultUrl);
			if (previousTop) preservedHubs[existingDefaultUrl] = previousTop;
		}
		const carriedAuthor = value.author ?? existing?.author;
		const next = writeCommsClientFileConfig({
			url: normalizedUrl,
			...hubEntry,
			...(carriedAuthor !== undefined ? { author: carriedAuthor } : {}),
			...(Object.keys(preservedHubs).length > 0 ? { hubs: preservedHubs } : {}),
		});
		return { config: next, url: normalizedUrl, isDefault: true };
	}
	const keepExistingTop =
		existingDefaultUrl !== undefined && existingDefaultUrl !== normalizedUrl;
	preservedHubs[normalizedUrl] = hubEntry;
	const next = writeCommsClientFileConfig({
		...(keepExistingTop ? { url: existingDefaultUrl } : {}),
		...(keepExistingTop && existing?.hubId !== undefined
			? { hubId: existing.hubId }
			: {}),
		...(keepExistingTop && existing?.token !== undefined
			? { token: existing.token }
			: {}),
		...(keepExistingTop && existing?.boardId !== undefined
			? { boardId: existing.boardId }
			: {}),
		...(existing?.author !== undefined ? { author: existing.author } : {}),
		hubs: preservedHubs,
	});
	return { config: next, url: normalizedUrl, isDefault: false };
}

export function removeCommsClientHub(urlOrHubId: string): {
	removedUrl: string;
	wasDefault: boolean;
} {
	const target = urlOrHubId.trim();
	if (!target) throw new Error("Specify a Hub URL or Hub ID to remove");
	const existing = readCommsClientFileConfig();
	if (!existing) throw new Error("No Comms Hubs are configured");
	let normalizedUrl: string | undefined;
	if (target.includes("://")) {
		normalizedUrl = normalizeServerUrl(target);
	} else if (BOARD_ID_PATTERN.test(target)) {
		normalizedUrl = resolveSavedUrlByHubId(existing, target);
	}
	if (!normalizedUrl)
		throw new Error(
			`No configured Comms Hub matches ${JSON.stringify(target)}`,
		);
	const isTop = existing.url === normalizedUrl;
	const hasInHubs = Boolean(
		existing.hubs && Object.hasOwn(existing.hubs, normalizedUrl),
	);
	if (!isTop && !hasInHubs)
		throw new Error(`No configured Comms Hub matches ${normalizedUrl}`);
	const nextHubs: Record<string, CommsClientHubEntry> = {};
	if (existing.hubs) {
		for (const [hubUrl, item] of Object.entries(existing.hubs)) {
			if (hubUrl === normalizedUrl) continue;
			nextHubs[hubUrl] = item;
		}
	}
	const remainingHubCount = Object.keys(nextHubs).length;
	if (isTop) {
		if (remainingHubCount === 0) {
			rmSync(agentCommsConfigPath("client.json"), { force: true });
		} else {
			writeCommsClientFileConfig({
				...(existing.author !== undefined ? { author: existing.author } : {}),
				hubs: nextHubs,
			});
		}
		return { removedUrl: normalizedUrl, wasDefault: true };
	}
	if (existing.url === undefined && remainingHubCount === 0) {
		rmSync(agentCommsConfigPath("client.json"), { force: true });
	} else {
		writeCommsClientFileConfig({
			...(existing.url !== undefined ? { url: existing.url } : {}),
			...(existing.hubId !== undefined ? { hubId: existing.hubId } : {}),
			...(existing.token !== undefined ? { token: existing.token } : {}),
			...(existing.boardId !== undefined ? { boardId: existing.boardId } : {}),
			...(existing.author !== undefined ? { author: existing.author } : {}),
			...(remainingHubCount > 0 ? { hubs: nextHubs } : {}),
		});
	}
	return { removedUrl: normalizedUrl, wasDefault: false };
}

export function backfillCommsClientHubId(url: string, hubId: string): boolean {
	if (!BOARD_ID_PATTERN.test(hubId)) return false;
	let normalizedUrl: string;
	try {
		normalizedUrl = normalizeServerUrl(url);
	} catch {
		return false;
	}
	const saved = readCommsClientFileConfig();
	if (!saved) return false;
	const isTop = saved.url === normalizedUrl;
	const hasInHubs = Boolean(
		saved.hubs && Object.hasOwn(saved.hubs, normalizedUrl),
	);
	if (!isTop && !hasInHubs) return false;
	// Never overwrite an already-saved hubId, and never create a duplicate hubId across two URLs.
	if (savedHubIdForUrl(saved, normalizedUrl) !== undefined) return false;
	if (resolveSavedUrlByHubId(saved, hubId) !== undefined) return false;
	if (isTop) {
		const nextHubs = saved.hubs ? { ...saved.hubs } : undefined;
		if (nextHubs && Object.hasOwn(nextHubs, normalizedUrl)) {
			nextHubs[normalizedUrl] = { ...nextHubs[normalizedUrl], hubId };
		}
		writeCommsClientFileConfig({
			...saved,
			hubId,
			...(nextHubs ? { hubs: nextHubs } : {}),
		});
		return true;
	}
	writeCommsClientFileConfig({
		...saved,
		hubs: {
			...saved.hubs,
			[normalizedUrl]: {
				...saved.hubs![normalizedUrl],
				hubId,
			},
		},
	});
	return true;
}

async function probeTrustedHubId(
	url: string,
	token: string | undefined,
	signal: AbortSignal,
): Promise<string | undefined> {
	try {
		const headers: Record<string, string> = {};
		if (token) headers["Authorization"] = `Bearer ${token}`;
		const response = await fetch(`${url}/api/status`, {
			method: "GET",
			headers,
			signal,
		});
		if (!response.ok) return undefined;
		const data: unknown = await response.json();
		if (
			data &&
			typeof data === "object" &&
			"hub_id" in data &&
			typeof data.hub_id === "string" &&
			BOARD_ID_PATTERN.test(data.hub_id)
		)
			return data.hub_id;
		return undefined;
	} catch {
		return undefined;
	}
}

export async function resolveCommsClientConnectionByHubIdWithBackfill(
	hubId: string,
	options?: {
		boardId?: string;
		author?: string;
		signal?: AbortSignal;
		timeoutMs?: number;
	},
): Promise<CommsClientConfig | undefined> {
	if (!BOARD_ID_PATTERN.test(hubId)) throw new Error("Invalid Hub ID");
	const overrides = {
		hubId,
		...(options?.boardId !== undefined ? { boardId: options.boardId } : {}),
		...(options?.author !== undefined ? { author: options.author } : {}),
	};
	const existing = resolveCommsClientConnection(overrides);
	if (existing) return existing;
	const saved = readCommsClientFileConfig();
	if (!saved) return undefined;
	// Only probe URLs and tokens already trusted in target-local client.json whose hubId is unset.
	const candidates: Array<{ url: string; token?: string }> = [];
	if (
		saved.url !== undefined &&
		savedHubIdForUrl(saved, saved.url) === undefined
	) {
		const entry = savedEntryForUrl(saved, saved.url);
		candidates.push({
			url: saved.url,
			...(entry?.token ? { token: entry.token } : {}),
		});
	}
	if (saved.hubs) {
		for (const [hubUrl, entry] of Object.entries(saved.hubs)) {
			if (hubUrl === saved.url) continue;
			if (entry.hubId !== undefined) continue;
			candidates.push({
				url: hubUrl,
				...(entry.token ? { token: entry.token } : {}),
			});
		}
	}
	if (candidates.length === 0) return undefined;
	const timeout = AbortSignal.timeout(options?.timeoutMs ?? 3_000);
	const signal = options?.signal
		? AbortSignal.any([options.signal, timeout])
		: timeout;
	const probed = await Promise.all(
		candidates.map(async (candidate) => ({
			url: candidate.url,
			hubId: await probeTrustedHubId(candidate.url, candidate.token, signal),
		})),
	);
	const counts = new Map<string, number>();
	for (const item of probed) {
		if (!item.hubId) continue;
		counts.set(item.hubId, (counts.get(item.hubId) ?? 0) + 1);
	}
	let writeFailedForRequested = false;
	for (const item of probed) {
		if (!item.hubId || counts.get(item.hubId) !== 1) continue;
		try {
			backfillCommsClientHubId(item.url, item.hubId);
		} catch {
			// Best-effort persistence on read-only configs.
			if (item.hubId === hubId) writeFailedForRequested = true;
		}
	}
	const persisted = resolveCommsClientConnection(overrides);
	if (persisted) return persisted;
	if (writeFailedForRequested && counts.get(hubId) === 1) {
		const matched = probed.find((item) => item.hubId === hubId);
		const freshSaved = readCommsClientFileConfig();
		const stillSaved =
			matched !== undefined &&
			freshSaved !== undefined &&
			(freshSaved.url === matched.url ||
				Boolean(
					freshSaved.hubs && Object.hasOwn(freshSaved.hubs, matched.url),
				));
		if (
			matched &&
			stillSaved &&
			resolveSavedUrlByHubId(freshSaved, hubId) === undefined
		)
			return resolveCommsClientConnection({ ...overrides, url: matched.url });
	}
	return undefined;
}

export function readCommsServerConfig(): CommsServerConfig | undefined {
	const file = agentCommsConfigPath("server.json");
	try {
		const raw = readOptionalJsonFile(file);
		if (raw === undefined) return undefined;
		const parsed = serverValidator.validate(raw);
		if (!parsed.ok)
			throw new Error(
				"Expected { archivePath, notesPath?, host, port, token?, defaultBoardId? }",
			);
		return {
			...parsed.value,
			archivePath: resolve(parsed.value.archivePath),
			...(parsed.value.notesPath
				? { notesPath: resolve(parsed.value.notesPath) }
				: {}),
		};
	} catch (error) {
		throw new Error(
			`Cannot read Comms server config at ${file}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
}

export function writeCommsServerConfig(
	value: CommsServerConfig,
): CommsServerConfig {
	const normalized: CommsServerConfig = {
		...value,
		archivePath: resolve(value.archivePath),
		...(value.notesPath ? { notesPath: resolve(value.notesPath) } : {}),
	};
	const parsed = serverValidator.validate(normalized);
	if (!parsed.ok) throw new Error("Invalid Comms server configuration");
	if (!isLoopbackHost(parsed.value.host) && !parsed.value.token)
		throw new Error(
			"Non-loopback Comms server binding requires a bearer token",
		);
	writeAtomicJsonFile(agentCommsConfigPath("server.json"), parsed.value);
	return parsed.value;
}

function savedHubIdForUrl(
	saved: CommsClientFileConfig | undefined,
	normalizedUrl: string,
): string | undefined {
	if (!saved) return undefined;
	const topLevelHubId = saved.url === normalizedUrl ? saved.hubId : undefined;
	const entryHubId =
		saved.hubs && Object.hasOwn(saved.hubs, normalizedUrl)
			? saved.hubs[normalizedUrl]?.hubId
			: undefined;
	if (
		topLevelHubId !== undefined &&
		entryHubId !== undefined &&
		topLevelHubId !== entryHubId
	)
		throw new Error(
			`Conflicting hubId configured for Comms server URL: ${normalizedUrl}`,
		);
	return topLevelHubId ?? entryHubId;
}

function resolveSavedUrlByHubId(
	saved: CommsClientFileConfig | undefined,
	hubId: string,
): string | undefined {
	if (!saved) return undefined;
	const matches = new Set<string>();
	if (saved.url !== undefined && savedHubIdForUrl(saved, saved.url) === hubId)
		matches.add(saved.url);
	if (saved.hubs) {
		for (const [hubUrl, entry] of Object.entries(saved.hubs)) {
			if (hubUrl === saved.url) continue;
			if (entry.hubId === hubId) matches.add(hubUrl);
		}
	}
	if (matches.size === 0) return undefined;
	if (matches.size > 1)
		throw new Error(
			`Ambiguous hubId in Comms client config: ${hubId} matches multiple URLs`,
		);
	return matches.values().next().value;
}

export function resolveCommsClientConnection(overrides?: {
	url?: string;
	hubId?: string;
	token?: string;
	boardId?: string;
	author?: string;
}): CommsClientConfig | undefined {
	const envHubId = nonEmptyEnv("AGENT_COMMS_HUB_ID");
	const requestedHubId = overrides?.hubId ?? envHubId;
	if (requestedHubId !== undefined && !BOARD_ID_PATTERN.test(requestedHubId))
		throw new Error("Invalid Hub ID");
	const explicitUrl = overrides?.url ?? nonEmptyEnv("AGENT_COMMS_URL");
	// Explicit local-archive env overrides saved client.json unless a remote URL or hubId is explicitly set.
	if (!explicitUrl && !requestedHubId && nonEmptyEnv("AGENT_COMMS_ARCHIVE"))
		return undefined;
	const saved = readCommsClientFileConfig();
	let url: string | undefined;
	if (requestedHubId !== undefined && overrides?.url === undefined) {
		// Target-local lookup by hubId never falls back to default url or AGENT_COMMS_URL.
		url = resolveSavedUrlByHubId(saved, requestedHubId);
	} else {
		url = explicitUrl ?? saved?.url;
	}
	if (!url) return undefined;
	const normalizedUrl = normalizeServerUrl(url);
	const savedHubId = savedHubIdForUrl(saved, normalizedUrl);
	if (
		requestedHubId !== undefined &&
		savedHubId !== undefined &&
		savedHubId !== requestedHubId
	)
		throw new Error(
			`Comms server URL ${normalizedUrl} is configured for a different hubId`,
		);
	// Never pair saved credentials or board defaults with a different overridden Hub URL.
	const savedMatchesTopLevel = saved?.url === normalizedUrl;
	const matchedHub =
		saved?.hubs && Object.hasOwn(saved.hubs, normalizedUrl)
			? saved.hubs[normalizedUrl]
			: undefined;
	const envUrl = nonEmptyEnv("AGENT_COMMS_URL");
	let envUrlMatches =
		overrides?.url === undefined && requestedHubId === undefined;
	if (!envUrlMatches) {
		if (envUrl !== undefined) {
			try {
				envUrlMatches = normalizeServerUrl(envUrl) === normalizedUrl;
			} catch {
				envUrlMatches = false;
			}
		} else {
			envUrlMatches = savedMatchesTopLevel;
		}
	}
	const savedToken = savedMatchesTopLevel
		? (saved?.token ?? matchedHub?.token)
		: matchedHub?.token;
	const token =
		overrides?.token ??
		(envUrlMatches ? nonEmptyEnv("AGENT_COMMS_TOKEN") : undefined) ??
		savedToken;
	const savedBoardId = savedMatchesTopLevel
		? (saved?.boardId ?? matchedHub?.boardId)
		: matchedHub?.boardId;
	const envBoardId = process.env["AGENT_COMMS_BOARD_ID"];
	// Explicit empty AGENT_COMMS_BOARD_ID="" selects the Hub default board without saved fallback.
	const boardId =
		overrides?.boardId ??
		((envUrlMatches ||
			(envHubId !== undefined && requestedHubId === envHubId)) &&
		envBoardId !== undefined
			? envBoardId.trim() || undefined
			: savedBoardId);
	const savedAuthor =
		(savedMatchesTopLevel ? saved?.author : undefined) ??
		matchedHub?.author ??
		saved?.author;
	const author =
		overrides?.author ?? nonEmptyEnv("AGENT_COMMS_AUTHOR") ?? savedAuthor;
	const hubId = requestedHubId ?? savedHubId;
	if (boardId !== undefined && !BOARD_ID_PATTERN.test(boardId))
		throw new Error("Invalid Board ID");
	if (author !== undefined && !AUTHOR_LABEL_PATTERN.test(author))
		throw new Error(
			"Author label must be 1-64 letters, digits, underscores or hyphens",
		);
	return {
		url: normalizedUrl,
		...(hubId ? { hubId } : {}),
		...(token ? { token } : {}),
		...(boardId ? { boardId } : {}),
		...(author ? { author } : {}),
	};
}
