import {
	closeSync,
	constants,
	fstatSync,
	openSync,
	readFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseEnv } from "node:util";
import { validatePlan } from "./config-validation.ts";

export { validateWorkers } from "./config-validation.ts";

type Environment = Record<string, string>;
export type Worker = {
	name: string;
	cwd: string;
	args: string[];
	env: Environment;
};

const switches = [
	"DISCORD_ENABLED",
	"DOT_DISCORD_ENABLED",
	"WHATSAPP_ENABLED",
	"GITHUB_ENABLED",
	"HERDR_ENABLED",
	"HERDR_MCP_ENABLED",
	"HERDR_EVENTS_ENABLED",
	"ROAM_ENABLED",
];

function keys(names: string) {
	return names.trim().split(/\s+/);
}

// Groups follow consumers, not prefixes. In particular, the watcher must not
// inherit provider credentials, and a WhatsApp-only relay cannot enable pairing.
const groups = {
	discord: keys(`
		DISCORD_BOT_TOKEN DISCORD_GUILD_ID DATABASE_PATH RATE_LIMIT_MAX RATE_LIMIT_WINDOW_SECONDS
		BURST_WINDOW_SECONDS BURST_GAP_SECONDS CHANNEL_TAIL_COUNT CALLBACK_BASE_URL CALLBACK_TTL_HOURS
		CALLBACK_MAX_POSTS CALLBACK_TEXT_LIMIT CALLBACK_RATE_LIMIT_MAX CALLBACK_RATE_LIMIT_WINDOW_SECONDS
		MAX_HOPS BOT_ALLOWLIST HTTP_HOST HTTP_PORT ROOM_GRANTS DM_GRANTS WAKE_WORD_CHANNEL_IDS
		WAKE_WORD_GRANTS AGENT_POST_CHANNEL_ID DURABLE_BRIDGE_PORT DURABLE_BRIDGE_CHANNEL_ID DURABLE_BRIDGE_TOKEN`),
	mail: keys("RESEND_API_KEY RESEND_FROM"),
	pairing: keys("DOT_BRIDGE_KEY DOT_RELAY_PORT DOT_ACTIVATION_PORT"),
	setup: keys("DOT_SETUP_URL"),
	dotDiscord: keys(
		"CALLBACK_BASE_URL DOT_DISCORD_CHANNEL DOT_DISCORD_OWNER DOT_RELAY_TOKEN DOT_WEBHOOK_SECRET",
	),
	relay: keys("DOT_RELAY_DB DOT_PUBLIC_PORT DOT_RELAY_PORT DOT_CALLBACK_HOST"),
	whatsapp: keys(
		"DOT_WHATSAPP_KEY WACLI_STORE_DIR DOT_WA_STATE_DIR DOT_WA_CHATS DOT_WA_BOT_JID DOT_RELAY_PORT",
	),
	providers: keys(
		"DOT_WHATSAPP_TOKEN DOT_WHATSAPP_MANAGEMENT_TOKEN DOT_WA_AGENTS DOT_WA_CALLBACK_BASE_URL",
	),
	watcher: keys(
		"DOT_WA_WEBHOOK_SECRET DOT_WA_PORT DOT_WA_WAKE_WORDS DOT_WA_BOT_PHRASE DOT_WA_CONTEXT DOT_WA_QUOTED_REPLIES",
	),
	github: keys(`
		GITHUB_REPO GITHUB_IGNORE GITHUB_SINCE GITHUB_SECRET GITHUB_DB GITHUB_PORT DOT_GITHUB_TOKEN
		GITHUB_MANAGEMENT_TOKEN GITHUB_ALLOWLIST GITHUB_COMMENTS GITHUB_READ_TOKEN DOT_CALLBACK_HOST`),
	herdr: keys(`
		HERDR_MCP_CORE_BINARY HERDR_MCP_CORE_SOCKET HERDR_MCP_CORE_SESSION HERDR_MCP_APP_BINARY
		HERDR_MCP_APP_SOCKET HERDR_MCP_STATE_DIR HERDR_MCP_WATCH_POLL_MS HERDR_MCP_READ_TOKEN
		HERDR_MCP_DELEGATE_TOKEN HERDR_MCP_HOST HERDR_MCP_PORT HERDR_MCP_WAIT_MAX HERDR_MCP_ORIGINS`),
	transport: keys(`
		HERDR_MCP_TOKEN HERDR_MCP_PUBLIC_URL HERDR_MCP_OAUTH_CLIENT_ID
		HERDR_MCP_OAUTH_REDIRECT_URIS HERDR_MCP_OAUTH_STATE_FILE HERDR_MCP_PROTOCOL_LOG`),
	events: keys(
		"HERDR_DB HERDR_PORT DOT_HERDR_TOKEN HERDR_INGEST_PORT HERDR_EVENTS_TOKEN DOT_CALLBACK_HOST",
	),
	ingest: keys("HERDR_MCP_EVENTS_URL HERDR_EVENTS_TOKEN"),
	roam: keys(
		"ROAM_URL ROAM_PORT ROAM_STATE_DIR ROAM_GUESTS ROAM_CONNECTIONS DOT_CALLBACK_HOST",
	),
};
const allowed = new Set([
	"AGENT_BRIDGE_STATE_DIR",
	...switches,
	...Object.values(groups).flat(),
]);

function readEnvironment(file: string): Environment {
	const fd = openSync(
		file,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
			throw new Error(
				"Use a private .env owned by the service user (chmod 600)",
			);
		const values: Environment = {};
		for (const [key, value] of Object.entries(
			parseEnv(readFileSync(fd, "utf8")),
		)) {
			if (!/^[A-Z][A-Z0-9_]*$/.test(key))
				throw new Error("Invalid Agent Bridge setting name");
			if (!allowed.has(key))
				throw new Error(`Unknown Agent Bridge setting: ${key}`);
			if (value) values[key] = value;
		}
		return values;
	} finally {
		closeSync(fd);
	}
}

export function loadConfig(envFile: string): { workers: Worker[] } {
	const env = readEnvironment(envFile);
	for (const key of switches) {
		env[key] ??= "0";
		if (env[key] !== "0" && env[key] !== "1")
			throw new Error(`${key} must be 0 or 1`);
	}

	const root =
		env.AGENT_BRIDGE_STATE_DIR ??
		join(homedir(), ".local", "state", "agent-bridge");
	if (!isAbsolute(root))
		throw new Error("AGENT_BRIDGE_STATE_DIR must be absolute");
	env.DATABASE_PATH ??= join(root, "discord", "links.sqlite3");
	env.DOT_RELAY_DB ??= join(root, "relay.sqlite");
	env.DOT_WA_STATE_DIR ??= join(root, "whatsapp");
	env.GITHUB_DB ??= join(root, "github.sqlite");
	env.HERDR_DB ??= join(root, "herdr.sqlite");
	env.ROAM_STATE_DIR ??= join(root, "roam");
	env.HERDR_MCP_STATE_DIR ??= join(root, "herdr-mcp");
	env.HERDR_MCP_OAUTH_STATE_FILE ??= join(
		env.HERDR_MCP_STATE_DIR,
		"oauth.json",
	);
	for (const key of [
		"DATABASE_PATH",
		"DOT_RELAY_DB",
		"DOT_WA_STATE_DIR",
		"WACLI_STORE_DIR",
		"GITHUB_DB",
		"HERDR_DB",
		"ROAM_STATE_DIR",
		"HERDR_MCP_STATE_DIR",
		"HERDR_MCP_OAUTH_STATE_FILE",
	]) {
		if (env[key] && !isAbsolute(env[key]))
			throw new Error(`${key} must be absolute`);
	}

	function select(...names: (keyof typeof groups | false)[]) {
		const selected: Environment = {};
		for (const name of names) {
			if (!name) continue;
			for (const key of groups[name])
				if (env[key] !== undefined) selected[key] = env[key];
		}
		return selected;
	}

	const workers: Worker[] = [];
	function add(
		name: string,
		directory: string,
		args: string[],
		env: Environment,
	) {
		workers.push({
			name,
			cwd: join(import.meta.dirname, directory),
			args,
			env,
		});
	}

	const dot = env.DOT_DISCORD_ENABLED === "1";
	const whatsapp = env.WHATSAPP_ENABLED === "1";
	if (dot && !env.DOT_BRIDGE_KEY && !env.DOT_RELAY_TOKEN)
		throw new Error(
			"DOT_DISCORD_ENABLED requires DOT_BRIDGE_KEY or signed webhook credentials",
		);
	if (env.DISCORD_ENABLED === "1")
		add(
			"discord",
			"discord",
			["main.ts", "--supervised"],
			select("discord", "mail", dot && "pairing", dot && "setup"),
		);
	if (dot || whatsapp)
		add(
			"relay",
			"relay",
			["service.ts"],
			select(
				"relay",
				dot && "pairing",
				dot && "dotDiscord",
				whatsapp && "whatsapp",
				whatsapp && "providers",
				whatsapp && !!env.DOT_WA_AGENTS && "mail",
			),
		);
	if (whatsapp)
		add("whatsapp", "relay", ["watcher.ts"], select("whatsapp", "watcher"));
	if (env.GITHUB_ENABLED === "1")
		add("github", "relay", ["github.ts"], select("github"));

	const events = env.HERDR_EVENTS_ENABLED === "1";
	if (events) {
		add("herdr-events", "relay", ["herdr.ts"], select("events"));
		env.HERDR_MCP_EVENTS_URL ??= `http://127.0.0.1:${env.HERDR_INGEST_PORT ?? "8802"}/ingest`;
	}
	const transport = env.HERDR_MCP_ENABLED === "1";
	if (transport && env.HERDR_ENABLED !== "1")
		throw new Error("HERDR_MCP_ENABLED requires HERDR_ENABLED");
	if (env.HERDR_ENABLED === "1") {
		add("herdr", "herdr/mcp", ["bin/herdr-mcp.mjs"], {
			...select("herdr", transport && "transport", events && "ingest"),
			HERDR_MCP_ENABLED: env.HERDR_MCP_ENABLED,
		});
	}
	if (env.ROAM_ENABLED === "1")
		add("roam", "roam", ["service.ts"], select("roam"));
	validatePlan(workers);
	return { workers };
}
