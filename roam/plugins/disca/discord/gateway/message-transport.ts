import {
	ChannelType,
	DiscordAPIError,
	type Client,
	type GuildEmoji,
	type MessageCreateOptions,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import { sendDiscordDelivery } from "../delivery/delivery.ts";
import type { DiscordDeliveryResult } from "../delivery/send-schema.ts";
import type {
	DiscordDeliveryEffect,
	DiscordDeliveryRequest,
} from "../delivery/delivery-contract.ts";
import type { DiscordInteractionStore } from "../interactions/interaction-store.ts";
import { discordPolicyChannelId, discordSurfaceAllowed } from "../policy.ts";
import { sanitizeDiscordLabel } from "../sanitize.ts";
import {
	reactionEmoji,
	type ServerEmoji,
	writeServerEmoji,
} from "../server-emoji.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import type { DiscordClientHooks } from "./ingress.ts";
import { discordHistoryCutoff } from "./message-history.ts";

export const usableEmoji = (emoji: Iterable<GuildEmoji>): ServerEmoji[] =>
	[...emoji]
		.filter(({ available }) => available !== false)
		.map((item) => ({
			id: item.id,
			name: item.name,
			animated: item.animated,
			server: sanitizeDiscordLabel(item.guild.name),
			url: item.imageURL({
				extension: item.animated ? "gif" : "png",
				size: 128,
			}),
		}));

/** SDK message effects and the destination policy that gates them. */
export function bindDiscordMessageTransport(
	client: Client,
	config: DiscaConfig,
	hooks: Pick<DiscordClientHooks, "managedThreadParent" | "catchUp">,
	interactions: DiscordInteractionStore,
	connected: () => boolean,
	stopped: () => boolean,
) {
	async function send(
		request: DiscordDeliveryRequest,
		nonce?: string,
		confirm?: (effect: DiscordDeliveryEffect) => void | Promise<void>,
		beforeOwnerPost?: () => void,
	): Promise<DiscordDeliveryResult> {
		const channel = await authorizedChannel(request.channelId);
		if (beforeOwnerPost) {
			if (!("guild" in channel) || channel.id !== request.channelId)
				throw new Error("Expected the owner's specified server destination.");
			beforeOwnerPost();
		}
		if (request.reaction && request.reaction.channelId !== request.channelId) {
			throw new Error(
				"Reaction target and destination must be in the same Discord channel.",
			);
		}
		const emoji = usableEmoji(
			("guild" in channel ? channel.guild : client).emojis.cache.values(),
		);
		return await sendDiscordDelivery(
			{
				post: async (payload) => {
					beforeOwnerPost?.();
					return await channel.send(payload);
				},
				prepareReaction: async (messageId, emoji) => {
					const target = await channel.messages.fetch({
						message: messageId,
						force: true,
					});
					return async () => await target.react(emoji);
				},
			},
			interactions,
			config,
			{
				...request,
				message: beforeOwnerPost
					? request.message
					: request.message && writeServerEmoji(request.message, emoji),
				title: request.title && writeServerEmoji(request.title, emoji),
				reaction: request.reaction && {
					...request.reaction,
					emoji: reactionEmoji(request.reaction.emoji, emoji),
				},
			},
			nonce,
			confirm,
		);
	}

	async function postProgress(
		channelId: string,
		nonce: string,
	): Promise<string> {
		const channel = await authorizedChannel(channelId);
		const payload: MessageCreateOptions = {
			content: "Thinking…",
			nonce,
			enforceNonce: true,
			allowedMentions: { parse: [], repliedUser: false },
		};
		return (await channel.send(payload)).id;
	}

	async function authorizedChannel(channelId: string) {
		if (!connected()) throw new Error("Discord is not connected.");
		const channel = await client.channels.fetch(channelId);
		if (!channel?.isSendable())
			throw new Error("Discord destination is unavailable.");
		const isDm = channel.type === ChannelType.DM;
		if (isDm && !channel.recipient?.id)
			throw new Error("Discord DM recipient is unavailable.");
		const policyChannelId = discordPolicyChannelId(
			config,
			channel,
			hooks.managedThreadParent,
		);
		if (
			!policyChannelId ||
			!discordSurfaceAllowed(
				config,
				policyChannelId,
				isDm,
				isDm ? channel.recipient?.id : undefined,
			)
		) {
			throw new Error("Discord destination is not allowed.");
		}
		if (isDm && !hooks.catchUp.bookmark(channel.id)) {
			const cutoff = discordHistoryCutoff();
			await retryDiscordWrite(() => {
				if (connected()) hooks.catchUp.baseline(channel.id, cutoff);
			});
		}
		if (!connected()) throw new Error("Discord is not connected.");
		return channel;
	}

	async function messageAuthorId(
		channelId: string,
		messageId: string,
	): Promise<string> {
		if (stopped() || !client.isReady())
			throw new Error("Discord is not connected.");
		const channel = await authorizedChannel(channelId);
		const message = await channel.messages.fetch({
			message: messageId,
			force: true,
		});
		if (message.author.bot)
			throw new Error("Cannot mention a bot or sibling by message handle.");
		return message.author.id;
	}

	async function deleteMessage(
		channelId: string,
		messageId: string,
	): Promise<void> {
		if (stopped() || !client.isReady())
			throw new Error("Discord is not connected.");
		const channel = await client.channels.fetch(channelId);
		if (!channel?.isTextBased() || !("messages" in channel)) {
			throw new Error(`Discord channel is unavailable: ${channelId}`);
		}
		try {
			await channel.messages.delete(messageId);
		} catch (error) {
			if (!(error instanceof DiscordAPIError && error.code === 10008))
				throw error;
		}
	}

	async function resolveChannel(
		destination: string | undefined,
		currentChannelId?: string,
	): Promise<string> {
		if (stopped()) throw new Error("Discord is not connected.");
		const value = destination?.trim();
		if (!value || value === "current") {
			if (!currentChannelId)
				throw new Error("No current Discord channel. Set channel explicitly.");
			return currentChannelId;
		}
		if (value === "dm")
			return await resolveDirectMessage(config.defaultDmUserId);
		if (/^\d+$/u.test(value)) return value;
		if (value.startsWith("dm:")) {
			const userId = value.slice(3).trim();
			if (!/^\d+$/u.test(userId))
				throw new Error("A DM destination must be dm:<user-id>.");
			return await resolveDirectMessage(userId);
		}
		if (value.startsWith("#")) return resolveNamedChannel(value);
		throw new Error(`Unknown Discord destination: ${value}`);
	}

	async function resolveDirectMessage(userId: string): Promise<string> {
		if (config.allowedUserIds.size > 0 && !config.allowedUserIds.has(userId)) {
			throw new Error("Discord DM recipient is not allowed.");
		}
		return (await (await client.users.fetch(userId)).createDM()).id;
	}

	function resolveNamedChannel(
		value: string,
		requireUniqueServerName = false,
	): string {
		const name = value.slice(1).toLowerCase();
		const matches = [...client.channels.cache.values()].filter((channel) => {
			if (!("name" in channel) || channel.name?.toLowerCase() !== name)
				return false;
			// A denied namesake must not silently redirect an owner DM to another server.
			if (requireUniqueServerName) return "guild" in channel;
			const policyChannelId = discordPolicyChannelId(
				config,
				channel,
				hooks.managedThreadParent,
			);
			return (
				policyChannelId &&
				channel.isSendable() &&
				discordSurfaceAllowed(config, policyChannelId, false)
			);
		});
		if (matches.length === 1 && matches[0]) return matches[0].id;
		if (matches.length > 1)
			throw new Error(`Discord channel ${value} is ambiguous. Use its id.`);
		throw new Error(`Unknown Discord destination: ${value}`);
	}

	function resolveOwnerRoom(destination: string): string {
		const id = destination.startsWith("#")
			? resolveNamedChannel(destination, true)
			: destination;
		const channel = client.channels.cache.get(id);
		if (
			!channel ||
			!("guild" in channel) ||
			!channel.isSendable() ||
			!(
				channel.type === ChannelType.GuildText ||
				channel.type === ChannelType.GuildAnnouncement ||
				channel.type === ChannelType.PublicThread ||
				channel.type === ChannelType.AnnouncementThread
			)
		)
			throw new Error(
				"Choose an accessible server text channel or public thread.",
			);
		const policyId = discordPolicyChannelId(
			config,
			channel,
			hooks.managedThreadParent,
		);
		if (!policyId || !discordSurfaceAllowed(config, policyId, false))
			throw new Error("Discord destination is not allowed.");
		return channel.id;
	}

	return {
		send,
		postProgress,
		messageAuthorId,
		deleteMessage,
		resolveChannel,
		resolveOwnerRoom,
	};
}
