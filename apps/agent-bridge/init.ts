import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const switchMap: Record<string, string> = {
	discord: "DISCORD_ENABLED",
	"dot-discord": "DOT_DISCORD_ENABLED",
	whatsapp: "WHATSAPP_ENABLED",
	github: "GITHUB_ENABLED",
	herdr: "HERDR_ENABLED",
	"herdr-mcp": "HERDR_MCP_ENABLED",
	"herdr-events": "HERDR_EVENTS_ENABLED",
	roam: "ROAM_ENABLED",
};

const generatedSecrets: Record<string, string[]> = {
	DOT_DISCORD_ENABLED: ["DOT_BRIDGE_KEY"],
	WHATSAPP_ENABLED: [
		"DOT_WHATSAPP_KEY",
		"DOT_WA_WEBHOOK_SECRET",
		"DOT_WHATSAPP_TOKEN",
		"DOT_WHATSAPP_MANAGEMENT_TOKEN",
	],
	GITHUB_ENABLED: [
		"GITHUB_SECRET",
		"DOT_GITHUB_TOKEN",
		"GITHUB_MANAGEMENT_TOKEN",
	],
	HERDR_ENABLED: ["HERDR_MCP_READ_TOKEN", "HERDR_MCP_DELEGATE_TOKEN"],
	HERDR_MCP_ENABLED: ["HERDR_MCP_TOKEN"],
	HERDR_EVENTS_ENABLED: ["DOT_HERDR_TOKEN", "HERDR_EVENTS_TOKEN"],
};

const manualFields: Record<string, string[]> = {
	DISCORD_ENABLED: ["DISCORD_BOT_TOKEN"],
	DOT_DISCORD_ENABLED: ["CALLBACK_BASE_URL", "DOT_SETUP_URL"],
	WHATSAPP_ENABLED: ["WACLI_STORE_DIR", "DOT_WA_CHATS or DOT_WA_WAKE_WORDS"],
	GITHUB_ENABLED: ["GITHUB_REPO", "GITHUB_SINCE"],
	ROAM_ENABLED: ["ROAM_GUESTS", "ROAM_CONNECTIONS"],
};

function parseEnable(raw: string | undefined) {
	if (!raw?.trim()) return new Set<string>();
	const enabled = new Set<string>();
	for (const part of raw.split(",")) {
		const token = part.trim().toLowerCase();
		if (!token) continue;
		const key = switchMap[token];
		if (!key) {
			throw new Error(
				`Unknown integration "${token}". Choose from: ${Object.keys(switchMap).join(", ")}`,
			);
		}
		enabled.add(key);
	}
	if (enabled.has("HERDR_MCP_ENABLED")) enabled.add("HERDR_ENABLED");
	return enabled;
}

export function initConfig(
	envFile: string,
	options: { enable?: string; force?: boolean },
) {
	const enabled = parseEnable(options.enable);
	const templatePath = join(import.meta.dirname, ".env.example");
	const template = readFileSync(templatePath, "utf8");

	const replacements = new Map<string, string>();
	for (const key of enabled) replacements.set(key, "1");

	const secretNames: string[] = [];
	for (const key of enabled) {
		for (const secretKey of generatedSecrets[key] ?? []) {
			if (!replacements.has(secretKey)) {
				replacements.set(secretKey, randomBytes(32).toString("hex"));
				secretNames.push(secretKey);
			}
		}
	}

	const rendered = template
		.split("\n")
		.map((line) => {
			const match = /^([A-Z][A-Z0-9_]*)=/.exec(line);
			if (!match) return line;
			const value = replacements.get(match[1]);
			return value === undefined ? line : `${match[1]}=${value}`;
		})
		.join("\n");

	mkdirSync(dirname(envFile), { recursive: true, mode: 0o700 });
	try {
		writeFileSync(envFile, rendered, {
			mode: 0o600,
			flag: options.force ? "w" : "wx",
		});
		chmodSync(envFile, 0o600);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EEXIST") {
			throw new Error(
				`${envFile} already exists. Pass --force to overwrite it.`,
			);
		}
		throw error;
	}

	const remaining = [
		...new Set([...enabled].flatMap((key) => manualFields[key] ?? [])),
	];
	console.log(`Initialized ${envFile} (mode 0600).`);
	console.log(
		"Enabled switches:",
		[...enabled].join(", ") || "none (edit switches in .env)",
	);
	if (secretNames.length) {
		console.log(
			"Generated random secrets (not printed):",
			secretNames.join(", "),
		);
	}
	if (remaining.length) {
		console.log("Fill in manually before starting:", remaining.join(", "));
	}
}
