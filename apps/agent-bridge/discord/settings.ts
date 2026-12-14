import { bearerHash, type RoomGrant, parseRoomGrants } from "./grants.ts";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isSnowflake, parseUniqueJson } from "./wire.ts";

export interface DurableBridge {
	port: number;
	token: string;
	room: string;
}

export interface DotBridge {
	token: string;
	setupUrl: string;
	relayPort: number;
	activationPort: number;
}

export class SettingsError extends Error {}

type Environment = Readonly<Record<string, string | undefined>>;
export type Settings = ReturnType<typeof loadSettings>;

function httpsUrl(raw: string, name: string) {
	const url = URL.parse(raw);
	if (
		!url ||
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		!/^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/.test(raw)
	)
		throw new SettingsError(
			name + " requires an HTTPS URL without credentials, query or fragment.",
		);
	return raw;
}

function linkTokens(
	name: string,
	raw: string,
	reserved: Set<string>,
): ReadonlyMap<string, string> {
	const grants = new Map<string, string>();
	if (!raw) return grants;
	try {
		const items = parseUniqueJson(raw);
		if (!Array.isArray(items)) throw new Error();
		for (const item of items) {
			if (
				!item ||
				typeof item !== "object" ||
				Object.keys(item).length !== 2 ||
				typeof item.token !== "string" ||
				item.token.length < 32 ||
				typeof item.link_id !== "string" ||
				!/^[0-9a-f]{32}$/.test(item.link_id)
			)
				throw new Error();
			const hash = bearerHash("Bearer " + item.token);
			if (!hash || reserved.has(hash)) throw new Error();
			reserved.add(hash);
			grants.set(hash, item.link_id);
		}
	} catch {
		throw new SettingsError(
			name + " requires unique dedicated tokens and exact link IDs.",
		);
	}
	return grants;
}

export function loadSettings(env: Environment = process.env) {
	const get = (key: string) => env[key]?.trim() ?? "";
	function integer(key: string, fallback: number, min: number, max: number) {
		const raw = get(key);
		if (!raw) return fallback;
		const value = Number(raw);
		if (!/^\d+$/.test(raw) || value < min || value > max)
			throw new SettingsError(
				`${key} must be an integer between ${min} and ${max}.`,
			);
		return value;
	}
	function optionalId(key: string) {
		const value = get(key);
		if (value && !isSnowflake(value))
			throw new SettingsError(key + " must be a Discord ID.");
		return value || null;
	}

	const discordToken = get("DISCORD_BOT_TOKEN");
	if (!discordToken) throw new SettingsError("DISCORD_BOT_TOKEN is required.");
	const resendApiKey = get("RESEND_API_KEY");
	const resendFrom = get("RESEND_FROM");
	if (
		Boolean(resendApiKey) !== Boolean(resendFrom) ||
		(resendFrom &&
			!/^(?:[^<>\n]+\s*<[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)$/.test(
				resendFrom,
			))
	)
		throw new SettingsError(
			"Set RESEND_API_KEY and a verified RESEND_FROM together, or neither.",
		);
	const botAllowlist = [
		...new Set(
			get("BOT_ALLOWLIST")
				.split(",")
				.map((id) => id.trim())
				.filter(Boolean),
		),
	];
	if (!botAllowlist.every(isSnowflake))
		throw new SettingsError("BOT_ALLOWLIST must contain Discord user IDs.");
	const httpHost = get("HTTP_HOST") || "127.0.0.1";
	if (/[\s/]/.test(httpHost))
		throw new SettingsError("HTTP_HOST must be a host without a path.");
	const base = get("CALLBACK_BASE_URL").replace(/\/+$/, "");
	const callbackBaseUrl = base ? httpsUrl(base, "CALLBACK_BASE_URL") : null;
	const agentPostChannelId = optionalId("AGENT_POST_CHANNEL_ID");
	let roomGrants: RoomGrant[];
	try {
		roomGrants = parseRoomGrants(get("ROOM_GRANTS"));
	} catch {
		throw new SettingsError(
			"ROOM_GRANTS must be an array of distinct tokens, room IDs and post permissions.",
		);
	}
	const reserved = new Set(roomGrants.map((grant) => grant.tokenHash));
	const dmGrants = linkTokens("DM_GRANTS", get("DM_GRANTS"), reserved);
	const wakeWordGrants = linkTokens(
		"WAKE_WORD_GRANTS",
		get("WAKE_WORD_GRANTS"),
		reserved,
	);
	const wakeWordChannels = new Set(
		get("WAKE_WORD_CHANNEL_IDS")
			.split(",")
			.map((id) => id.trim())
			.filter(Boolean),
	);
	if (![...wakeWordChannels].every(isSnowflake))
		throw new SettingsError(
			"WAKE_WORD_CHANNEL_IDS must contain Discord channel IDs.",
		);
	const keyFile = get("DOT_BRIDGE_KEY_FILE");
	const key = get("DOT_BRIDGE_KEY");
	if (key && keyFile)
		throw new SettingsError(
			"Set DOT_BRIDGE_KEY or DOT_BRIDGE_KEY_FILE, not both.",
		);
	if ((dmGrants.size || key || keyFile) && !callbackBaseUrl)
		throw new SettingsError(
			"Dot pairing and DM grants require CALLBACK_BASE_URL.",
		);

	let dotBridge: DotBridge | null = null;
	if (key || keyFile) {
		const setupUrl = httpsUrl(get("DOT_SETUP_URL"), "DOT_SETUP_URL");
		if (setupUrl.length > 1500 || /[<>@]/.test(setupUrl))
			throw new SettingsError("Invalid DOT_SETUP_URL.");
		let token: string;
		try {
			token =
				key ||
				readFileSync(
					keyFile.startsWith("~/")
						? join(homedir(), keyFile.slice(2))
						: keyFile,
					"utf8",
				).trim();
		} catch {
			throw new SettingsError("Cannot read DOT_BRIDGE_KEY_FILE.");
		}
		if (!/^[a-f0-9]{64}$/.test(token))
			throw new SettingsError("Expected a 32-byte lowercase hex Dot key.");
		const relayPort = integer("DOT_RELAY_PORT", 8796, 1, 65535);
		const activationPort = integer("DOT_ACTIVATION_PORT", 8797, 1, 65535);
		if (relayPort === activationPort)
			throw new SettingsError("Dot relay and activation ports must differ.");
		dotBridge = { token, setupUrl, relayPort, activationPort };
	}

	let durableBridge: DurableBridge | null = null;
	const room = optionalId("DURABLE_BRIDGE_CHANNEL_ID");
	const token = get("DURABLE_BRIDGE_TOKEN");
	const port = integer("DURABLE_BRIDGE_PORT", 0, 1, 65535);
	if (room || port || token) {
		if (!port || !room || !/^[A-Za-z0-9_-]{32,128}$/.test(token))
			throw new SettingsError(
				"Set a valid DURABLE_BRIDGE_PORT, TOKEN and CHANNEL_ID together.",
			);
		durableBridge = { room, token, port };
	}

	for (const credential of [
		discordToken,
		resendApiKey,
		dotBridge?.token,
		durableBridge?.token,
	])
		if (
			credential &&
			wakeWordGrants.has(bearerHash("Bearer " + credential) ?? "")
		)
			throw new SettingsError("WAKE_WORD_GRANTS requires dedicated tokens.");

	return {
		discordToken,
		discordGuildId: optionalId("DISCORD_GUILD_ID"),
		resendApiKey,
		resendFrom,
		databasePath: get("DATABASE_PATH") || "data/links.sqlite3",
		rateLimitMax: integer("RATE_LIMIT_MAX", 5, 1, 100),
		rateLimitWindowSeconds: integer(
			"RATE_LIMIT_WINDOW_SECONDS",
			600,
			60,
			86400,
		),
		burstWindowSeconds: integer("BURST_WINDOW_SECONDS", 45, 30, 60),
		burstGapSeconds: integer("BURST_GAP_SECONDS", 5, 2, 10),
		channelTailCount: integer("CHANNEL_TAIL_COUNT", 5, 0, 10),
		callbackBaseUrl,
		callbackTtlHours: integer("CALLBACK_TTL_HOURS", 24, 0, 8760),
		callbackMaxPosts: integer("CALLBACK_MAX_POSTS", 5, 1, 50),
		callbackTextLimit: integer("CALLBACK_TEXT_LIMIT", 8000, 1, 16000),
		callbackRateLimitMax: integer("CALLBACK_RATE_LIMIT_MAX", 20, 1, 1000),
		callbackRateLimitWindowSeconds: integer(
			"CALLBACK_RATE_LIMIT_WINDOW_SECONDS",
			600,
			60,
			86400,
		),
		maxHops: integer("MAX_HOPS", 3, 1, 20),
		botAllowlist,
		httpHost,
		httpPort: integer("HTTP_PORT", 8787, 1, 65535),
		roomGrants,
		dmGrants,
		wakeWordGrants,
		wakeWordChannels,
		dotBridge,
		durableBridge,
		allowsAgentPost: (channelId: string) =>
			!agentPostChannelId || channelId === agentPostChannelId,
	};
}
