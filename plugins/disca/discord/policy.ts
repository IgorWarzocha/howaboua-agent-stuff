import { ChannelType } from "discord.js";
import type { ChannelPolicy, DiscaConfig } from "./config.ts";
import type { FindManagedThreadParent } from "./threads/managed-threads.ts";

/** Apply the parent's policy without changing actual message/channel identity. */
export function discordPolicyChannelId(
	config: DiscaConfig,
	channel:
		| { id: string; type: ChannelType; parentId?: string | null }
		| null
		| undefined,
	managedParent?: FindManagedThreadParent,
): string | undefined {
	if (!channel || channel.type === ChannelType.PrivateThread) return undefined;
	if (
		channel.type !== ChannelType.DM &&
		config.excludedChannelIds.has(channel.id)
	)
		return undefined;
	const parent = managedParent?.(channel.id);
	if (parent === undefined) return channel.id;
	return parent !== null &&
		channel.type === ChannelType.PublicThread &&
		channel.parentId === parent
		? parent
		: undefined;
}

export function matchesDiscordWakePolicy(options: {
	isDm: boolean;
	channelId: string;
	channelPolicy: ChannelPolicy;
	allowedChannelIds: ReadonlySet<string>;
	excludedChannelIds: ReadonlySet<string>;
	mentioned: boolean;
	isReplyToBot: boolean;
	content: string;
	aliasPattern: RegExp | null;
}): boolean {
	if (!options.isDm && options.excludedChannelIds.has(options.channelId))
		return false;
	if (options.isDm) return true;
	if (
		options.allowedChannelIds.size > 0 &&
		!options.allowedChannelIds.has(options.channelId)
	) {
		return false;
	}
	if (options.channelPolicy === "all") return true;
	if (options.channelPolicy === "channels") {
		return options.allowedChannelIds.has(options.channelId);
	}
	return (
		options.mentioned ||
		options.isReplyToBot ||
		Boolean(options.aliasPattern?.test(options.content))
	);
}

export function buildAliasPattern(aliases: readonly string[]): RegExp | null {
	const unique = new Map<string, string>();
	for (const raw of aliases) {
		const value = raw.trim();
		if (!value) continue;
		const key = value.toLowerCase();
		if (!unique.has(key)) unique.set(key, value);
	}
	const escaped = [...unique.values()]
		.sort((a, b) => b.length - a.length)
		.map(escapeRegExp);
	if (escaped.length === 0) return null;
	return new RegExp(
		`(?<![\\p{L}\\p{N}_])(?:${escaped.join("|")})(?![\\p{L}\\p{N}_])`,
		"iu",
	);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function discordSurfaceAllowed(
	config: DiscaConfig,
	channelId: string,
	isDm: boolean,
	userId?: string,
): boolean {
	if (
		userId &&
		config.allowedUserIds.size > 0 &&
		!config.allowedUserIds.has(userId)
	)
		return false;
	return matchesDiscordWakePolicy({
		isDm,
		channelId,
		channelPolicy: config.channelPolicy,
		excludedChannelIds: config.excludedChannelIds,
		allowedChannelIds: config.allowedChannelIds,
		mentioned: true,
		isReplyToBot: false,
		content: "",
		aliasPattern: null,
	});
}
