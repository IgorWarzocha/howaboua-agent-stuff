import {
	ChannelType,
	DiscordAPIError,
	PermissionFlagsBits,
	type Channel,
	type Client,
	type Message,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import type { FindManagedThreadParent } from "../threads/managed-threads.ts";
import { discordPolicyChannelId, discordSurfaceAllowed } from "../policy.ts";

const DISCORD_EPOCH = 1_420_070_400_000;
const PAGE_SIZE = 100;

export function compareDiscordIds(left: string, right: string): number {
	return (
		left.length - right.length || (left < right ? -1 : left > right ? 1 : 0)
	);
}

/** Inclusive upper bound just before this millisecond, independent of worker and sequence bits. */
export function discordHistoryCutoff(now = Date.now()): string {
	return ((BigInt(now - DISCORD_EPOCH) << 22n) - 1n).toString();
}

type ReadableChannel = Extract<
	Channel,
	{
		type:
			| ChannelType.DM
			| ChannelType.GuildText
			| ChannelType.GuildAnnouncement
			| ChannelType.PublicThread
			| ChannelType.AnnouncementThread
			| ChannelType.GuildVoice
			| ChannelType.GuildStageVoice;
	}
>;

type HistorySurface = { channel: ReadableChannel; readable: boolean };

export class DiscordMessageHistory {
	private readonly client: Client;
	private readonly config: DiscaConfig;
	private readonly managedParent: FindManagedThreadParent | undefined;

	constructor(
		client: Client,
		config: DiscaConfig,
		managedParent?: FindManagedThreadParent,
	) {
		this.client = client;
		this.config = config;
		this.managedParent = managedParent;
	}

	candidates(remembered: Iterable<string>): Set<string> {
		const known = new Set([...remembered, ...this.config.allowedChannelIds]);
		for (const channel of this.client.channels.cache.values()) {
			if (channel.isThread() && !known.has(channel.id)) continue;
			if (this.policySurface(channel)?.readable) known.add(channel.id);
		}
		return known;
	}

	canFollow(channel: Channel): boolean {
		return this.policySurface(channel)?.readable === true;
	}

	async surface(
		channelId: string,
		signal: AbortSignal,
	): Promise<HistorySurface | undefined> {
		signal.throwIfAborted();
		if (
			this.config.excludedChannelIds.has(channelId) &&
			this.client.channels.cache.get(channelId)?.type !== ChannelType.DM
		)
			return undefined;
		try {
			const cached = this.client.channels.cache.get(channelId);
			// A managed thread may have been archived, reopened, moved out of view or deleted offline.
			const channel = await this.client.channels.fetch(channelId, {
				force:
					!cached ||
					cached.partial ||
					cached.isThread() ||
					cached.type === ChannelType.DM,
			});
			signal.throwIfAborted();
			return this.policySurface(channel);
		} catch (error) {
			signal.throwIfAborted();
			if (isUnavailableDiscordHistory(error)) return undefined;
			throw error;
		}
	}

	async between(
		channel: ReadableChannel,
		after: string,
		through: string,
		signal: AbortSignal,
	): Promise<Message[]> {
		if (compareDiscordIds(after, through) >= 0) return [];
		const messages = new Map<string, Message>();
		// Page newest-to-oldest because Discord exposes only one cursor per call. Read all
		// pages first so a failed request cannot advance the bookmark past an older gap.
		let before = (BigInt(through) + 1n).toString();
		while (true) {
			signal.throwIfAborted();
			const page = await channel.messages.fetch({
				before,
				limit: PAGE_SIZE,
				cache: false,
			});
			signal.throwIfAborted();
			let oldest = before;
			for (const message of page.values()) {
				if (
					message.channelId !== channel.id ||
					compareDiscordIds(message.id, before) >= 0
				) {
					throw new Error(
						"Discord returned a message outside the history page.",
					);
				}
				if (compareDiscordIds(message.id, oldest) < 0) oldest = message.id;
				if (compareDiscordIds(message.id, after) > 0)
					messages.set(message.id, message);
			}
			if (page.size < PAGE_SIZE || compareDiscordIds(oldest, after) <= 0) break;
			before = oldest;
		}
		return [...messages.values()];
	}

	private policySurface(channel: Channel | null): HistorySurface | undefined {
		if (!channel) return undefined;
		const policyId = discordPolicyChannelId(
			this.config,
			channel,
			this.managedParent,
		);
		if (!policyId) return undefined;
		if (channel.type === ChannelType.DM) {
			const recipient = channel.recipient;
			return recipient &&
				discordSurfaceAllowed(this.config, policyId, true, recipient.id)
				? { channel, readable: true }
				: undefined;
		}
		if (
			channel.type !== ChannelType.GuildText &&
			channel.type !== ChannelType.GuildAnnouncement &&
			channel.type !== ChannelType.PublicThread &&
			channel.type !== ChannelType.AnnouncementThread &&
			channel.type !== ChannelType.GuildVoice &&
			channel.type !== ChannelType.GuildStageVoice
		)
			return undefined;
		if (
			!discordSurfaceAllowed(this.config, policyId, false) ||
			!channel.guild.available
		)
			return undefined;
		const bot = channel.guild.members.me;
		const permissions = bot && channel.permissionsFor(bot);
		if (!permissions?.has(PermissionFlagsBits.ViewChannel)) return undefined;
		return {
			channel,
			readable: permissions.has(PermissionFlagsBits.ReadMessageHistory),
		};
	}
}

export function isUnavailableDiscordHistory(error: unknown): boolean {
	return (
		error instanceof DiscordAPIError &&
		(error.status === 403 || error.code === 10003)
	);
}
