import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import type { Worker } from "./config.ts";

export function validatePlan(workers: Worker[]) {
	const ports = new Map<number, string>();
	for (const { name, env } of workers) {
		function listen(key: string, fallback: number) {
			const port = Number(env[key] ?? fallback);
			if (!Number.isInteger(port) || port < 1 || port > 65535)
				throw new Error(`Invalid ${key}`);
			const previous = ports.get(port);
			if (previous) throw new Error(`${key} conflicts with ${previous}`);
			ports.set(port, key);
		}
		function required(...keys: string[]) {
			for (const key of keys)
				if (!env[key]?.trim()) throw new Error(`${name} requires ${key}`);
		}

		switch (name) {
			case "discord":
				required("DISCORD_BOT_TOKEN");
				if (env.DOT_BRIDGE_KEY) listen("DOT_ACTIVATION_PORT", 8797);
				if (
					env.CALLBACK_BASE_URL ||
					(env.ROOM_GRANTS && env.ROOM_GRANTS !== "[]") ||
					(env.WAKE_WORD_GRANTS && env.WAKE_WORD_GRANTS !== "[]")
				)
					listen("HTTP_PORT", 8787);
				break;
			case "relay":
				listen("DOT_PUBLIC_PORT", 8795);
				listen("DOT_RELAY_PORT", 8796);
				break;
			case "whatsapp":
				listen("DOT_WA_PORT", 47991);
				required(
					"WACLI_STORE_DIR",
					"DOT_WHATSAPP_KEY",
					"DOT_WA_WEBHOOK_SECRET",
				);
				if (!env.DOT_WA_CHATS && !env.DOT_WA_WAKE_WORDS?.trim())
					throw new Error("Set DOT_WA_CHATS or DOT_WA_WAKE_WORDS");
				if (env.DOT_WA_BOT_JID) required("DOT_WA_BOT_PHRASE");
				if (
					[...env.DOT_WA_WEBHOOK_SECRET].length < 32 ||
					env.DOT_WA_WEBHOOK_SECRET === env.DOT_WHATSAPP_KEY
				)
					throw new Error(
						"Use an independent DOT_WA_WEBHOOK_SECRET of at least 32 characters",
					);
				break;
			case "github":
				listen("GITHUB_PORT", 8798);
				required(
					"GITHUB_REPO",
					"GITHUB_SINCE",
					"GITHUB_SECRET",
					"GITHUB_MANAGEMENT_TOKEN",
					"DOT_GITHUB_TOKEN",
				);
				break;
			case "herdr-events":
				listen("HERDR_PORT", 8801);
				listen("HERDR_INGEST_PORT", 8802);
				required("DOT_HERDR_TOKEN", "HERDR_EVENTS_TOKEN");
				if (
					env.DOT_HERDR_TOKEN === env.HERDR_EVENTS_TOKEN ||
					![env.DOT_HERDR_TOKEN, env.HERDR_EVENTS_TOKEN].every((key) =>
						/^[!-~]{32,}$/.test(key),
					)
				)
					throw new Error(
						"Use distinct Herdr event secrets of at least 32 printable ASCII characters",
					);
				break;
			case "roam":
				listen("ROAM_PORT", 8803);
				required("ROAM_GUESTS", "ROAM_CONNECTIONS");
				break;
			case "herdr":
				listen("HERDR_MCP_PORT", 8792);
				if (
					env.HERDR_MCP_ENABLED === "0" ||
					env.HERDR_MCP_READ_TOKEN ||
					env.HERDR_MCP_DELEGATE_TOKEN
				)
					required("HERDR_MCP_READ_TOKEN", "HERDR_MCP_DELEGATE_TOKEN");
				if (
					env.HERDR_MCP_ENABLED === "1" &&
					!/^[a-f0-9]{64}$/.test(env.HERDR_MCP_TOKEN ?? "")
				)
					throw new Error(
						"HERDR_MCP_TOKEN must be 64 lowercase hex characters",
					);
				break;
		}
	}
}

// Defer child dependencies until after install:enabled. Call only offline
// readers; opening databases or binding ports would race the running service.
const require = createRequire(import.meta.url);
export function validateWorkers(workers: Worker[]) {
	for (const { name, env } of workers) {
		switch (name) {
			case "discord":
				require("./discord/app.ts");
				require("./discord/settings.ts").loadSettings(env);
				break;
			case "relay":
				try {
					require("./relay/config.ts").configuration(env);
				} catch (error) {
					if (error instanceof SyntaxError)
						throw new Error("Invalid WhatsApp JSON");
					throw error;
				}
				break;
			case "github":
				require("./relay/github.ts").githubConfiguration(env);
				break;
			case "herdr-events":
				require("./relay/herdr.ts");
				break;
			case "roam":
				require("./roam/settings.ts").check(
					require("./roam/service.ts").settingsFrom(env),
				);
				break;
			case "herdr": {
				const cfg = require("./herdr/mcp/src/server.mjs").config(env);
				if (cfg.coreSocket && !isAbsolute(cfg.coreSocket))
					throw new Error("HERDR_MCP_CORE_SOCKET must be absolute");
				if (
					cfg.mcpEnabled &&
					[
						env.HERDR_MCP_READ_TOKEN,
						env.HERDR_MCP_DELEGATE_TOKEN,
						env.HERDR_EVENTS_TOKEN,
					].includes(env.HERDR_MCP_TOKEN)
				)
					throw new Error("Use a separate HERDR_MCP_TOKEN");
				if (cfg.oauthResource)
					require("./herdr/mcp/src/oauth.mjs").oauthConfig({
						resource: cfg.oauthResource,
						stateFile: cfg.oauthStateFile,
						clientId: cfg.oauthClientId,
						redirectUris: cfg.oauthRedirectUris,
					});
				break;
			}
		}
	}
}
