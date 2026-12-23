import { parseEnv } from "node:util";
import { CHANNEL_POLICIES } from "../discord/config.ts";
import { DISCORD_STATUS_TYPES } from "../discord/presence.ts";
import type { AgentSettings, DiscordSettings } from "../contract.ts";

/** An old bot's .env, split into settings and secrets. `read` names what was found, never a value. */
export function readBotEnv(text: string, current: AgentSettings) {
	const env = parseEnv(text);
	const read: string[] = [];
	const value = (key: string) => {
		const found = env[key]?.trim();
		if (found) read.push(key);
		return found || undefined;
	};
	const list = (key: string) =>
		value(key)
			?.split(",")
			.map((item) => item.trim())
			.filter(Boolean);
	const number = (key: string) => {
		const found = Number(value(key) ?? Number.NaN);
		return Number.isSafeInteger(found) ? found : undefined;
	};
	const megabytes = (key: string) => {
		const bytes = number(key);
		return bytes ? Math.max(1, Math.ceil(bytes / 1024 / 1024)) : undefined;
	};
	const policy = value("CHANNEL_POLICY");
	const statusType = value("DISCORD_STATUS_TYPE");
	const aliases = list("TRIGGER_ALIASES");
	const found: {
		[K in keyof DiscordSettings]?: DiscordSettings[K] | undefined;
	} = {
		ownerId: value("OWNER_DISCORD_ID"),
		dmUserId: value("DEFAULT_DM_USER_ID"),
		allowedUserIds: list("ALLOWED_USER_IDS"),
		channelPolicy: CHANNEL_POLICIES.find((item) => item === policy),
		allowedChannelIds: list("ALLOWED_CHANNEL_IDS"),
		excludedChannelIds: list("EXCLUDED_CHANNEL_IDS"),
		aliases,
		statusText: value("DISCORD_STATUS_TEXT"),
		statusType: DISCORD_STATUS_TYPES.find((item) => item === statusType),
		wakeMin: number("AMBIENT_WAKE_MIN_MESSAGES"),
		wakeMax: number("AMBIENT_WAKE_MAX_MESSAGES"),
		maxQueue: number("MAX_QUEUE"),
		maxFileMb: megabytes("MAX_ATTACHMENT_BYTES"),
		maxTotalMb: megabytes("MAX_TOTAL_ATTACHMENT_BYTES"),
		retentionDays: number("ATTACHMENT_RETENTION_DAYS"),
		bridgePort: number("DURABLE_BRIDGE_PORT"),
		bridgeChannelId: value("DURABLE_BRIDGE_CHANNEL_ID"),
		externalAgentBotId: value("EXTERNAL_AGENT_BOT_ID"),
	};
	const discord = Object.fromEntries(
		Object.entries(found).filter(([, item]) => item !== undefined),
	) as Partial<DiscordSettings>;
	return {
		settings: {
			...current,
			discord: { ...current.discord, ...discord },
		},
		secrets: {
			bot: value("DISCORD_BOT_TOKEN") ?? value("GATEWAY_BOT_TOKEN"),
			bridge: value("DURABLE_BRIDGE_TOKEN"),
		},
		read,
	};
}
