import type { DiscordPresence } from "./presence.ts";
import type { SharedGateway } from "./shared-gateway/requests.ts";

export const CHANNEL_POLICIES = ["mentions", "channels", "all"] as const;
export type ChannelPolicy = (typeof CHANNEL_POLICIES)[number];

export interface DiscaConfig {
	/** What people call the agent. Used in Discord's menus and the agent's own directions. */
	name: string;
	projectRoot: string | undefined;
	checkProject(): Promise<void>;
	workspaceAssets: boolean;
	configPath: string | undefined;
	dataDir: string;
	assetsDir: string;
	wakeWordsFile: string;
	/** Optional Roam Page reader for wake words (used when Pages are active; falls back to disk otherwise). */
	wakeWords?:
		| {
				readonly page: () => string;
				readonly read: (id: string) => Promise<string | undefined>;
		  }
		| undefined;
	ownerId?: string | undefined;
	externalAgentBotId?: string | undefined;
	/** This bot's connection, lent to Agent Bridge for one channel. */
	connector?: { port: number; token: string; room: string } | undefined;
	/** The other way round: one channel through somebody else's connection, instead of a bot of its own. */
	sharedGateway?: SharedGateway | undefined;
	token: string;
	defaultDmUserId: string;
	allowedUserIds: ReadonlySet<string>;
	channelPolicy: ChannelPolicy;
	allowedChannelIds: ReadonlySet<string>;
	excludedChannelIds: ReadonlySet<string>;
	triggerAliases: string[];
	discordStatusText: string;
	discordStatusType: DiscordPresence["type"];
	discordChatEnabled: boolean;
	ambientWakeMinMessages: number;
	ambientWakeMaxMessages: number;
	recentContextMessages: number;
	maxQueue: number;
	maxAttachmentBytes: number;
	maxTotalAttachmentBytes: number;
	attachmentRetentionDays: number;
}
