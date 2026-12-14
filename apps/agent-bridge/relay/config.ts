import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { target } from "./delivery.ts";
import { snowflake } from "./protocol.ts";
import { whatsappConfiguration } from "./whatsapp-config.ts";

const expand = (path: string) => path.replace(/^~\//, homedir() + "/");

export function configuration(env: NodeJS.ProcessEnv) {
	const keyFile = env.DOT_BRIDGE_KEY_FILE;
	const key = env.DOT_BRIDGE_KEY?.trim();
	if (key && keyFile)
		throw new Error("Set DOT_BRIDGE_KEY or DOT_BRIDGE_KEY_FILE, not both.");
	const bridgeKey = keyFile
		? readFileSync(expand(keyFile), "ascii").trim()
		: (key ?? "");
	if ((keyFile || key) && !/^[0-9a-f]{64}$/.test(bridgeKey))
		throw new Error("Expected a 64-character hex bridge key");
	const token = env.DOT_RELAY_TOKEN ?? "",
		secret = env.DOT_WEBHOOK_SECRET ?? "",
		owner = env.DOT_DISCORD_OWNER ?? "";
	if ((token || secret || owner) && !(token && secret && owner))
		throw new Error("Incomplete optional signed webhook configuration");
	const channel = env.DOT_DISCORD_CHANNEL ?? "";
	let host = "",
		prefix = "";
	if (bridgeKey || secret) {
		const base = (env.CALLBACK_BASE_URL ?? "").replace(/\/+$/, "");
		if (base.includes("?") || !URL.canParse(base))
			throw new Error("Invalid CALLBACK_BASE_URL");
		host = new URL(base).hostname;
		prefix = target(base, host).replace(/\/$/, "");
		if (!snowflake(channel)) throw new Error("Expected a Discord channel ID");
	}
	const wakeKey = env.DOT_WHATSAPP_KEY ?? "",
		wakeToken = env.DOT_WHATSAPP_TOKEN ?? "";
	const whatsapp = whatsappConfiguration(env);
	if (
		(wakeKey || wakeToken || whatsapp.chats.size) &&
		!(
			wakeKey &&
			(wakeToken || whatsapp.agents.size) &&
			env.WACLI_STORE_DIR &&
			env.DOT_WA_STATE_DIR
		)
	)
		throw new Error("Incomplete WhatsApp configuration");
	if (!(bridgeKey || token || wakeKey))
		throw new Error("Configure Discord pairing, a signed webhook or WhatsApp");
	const secrets = [
		token,
		secret,
		bridgeKey,
		wakeKey,
		wakeToken,
		...whatsapp.management.values(),
	].filter(Boolean);
	if (
		secrets.some((s) => s.length < 32) ||
		new Set(secrets).size !== secrets.length
	)
		throw new Error("Use distinct secrets of at least 32 characters");
	const ports = [
		Number(env.DOT_PUBLIC_PORT ?? 8795),
		Number(env.DOT_RELAY_PORT ?? 8796),
		Number(env.DOT_ACTIVATION_PORT ?? 8797),
	];
	if (
		new Set(ports).size !== 3 ||
		ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)
	)
		throw new Error("Specify three distinct TCP ports");
	const [publicPort, internalPort, activationPort] = ports;
	const db = expand(env.DOT_RELAY_DB ?? "");
	if (!isAbsolute(db))
		throw new Error("Use an absolute private DOT_RELAY_DB path");
	return {
		db,
		publicPort,
		internalPort,
		activationPort,
		token,
		secret,
		bridgeKey,
		wakeKey,
		wakeToken,
		whatsapp,
		secrets,
		discord: { owner, channel, host, prefix },
		callbackHost: env.DOT_CALLBACK_HOST ?? "connectors.api.openai.com",
	};
}
export type Config = ReturnType<typeof configuration>;
