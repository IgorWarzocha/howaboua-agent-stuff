import { DiscordAPIError, MessageType, type Message } from "discord.js";
import type { DiscordContextLine, DiscordMessageHandle } from "../contracts.ts";
import type { DiscaConfig } from "../config.ts";
import { findCachedDiscordAttachmentPath } from "./attachments.ts";
import { stickerText } from "./stickers.ts";
import { humanizeDiscordText, sanitizeDiscordLabel } from "../sanitize.ts";
import {
	discordSibling,
	hasExternalAgentMarker,
	isExternalAgentAuthor,
} from "../sibling.ts";

interface ObservedMessage {
	messageId: string;
	senderName: string;
	body: string;
}

export interface DiscordMessageContext {
	lines: DiscordContextLine[];
	handles: Readonly<Record<string, DiscordMessageHandle>>;
}

interface DiscordReplyContext {
	isReplyToBot: boolean;
	replyToConnector: boolean;
	messages: ObservedMessage[];
}

export async function readDiscordReplyContext(
	message: Message,
	botId: string,
	config: DiscaConfig,
	replay?: {
		signal?: AbortSignal | undefined;
		page?: ReadonlyMap<string, Message> | undefined;
	},
): Promise<DiscordReplyContext> {
	const messages: ObservedMessage[] = [];
	const seen = new Set<string>([message.id]);
	let reference = message.type === MessageType.Reply ? message.reference : null;
	let isReplyToBot = false;
	let replyToConnector = false;

	while (reference?.messageId && messages.length < 4) {
		replay?.signal?.throwIfAborted();
		if (reference.channelId && reference.channelId !== message.channelId) break;
		if (seen.has(reference.messageId)) break;
		seen.add(reference.messageId);
		const parent =
			replay?.page?.get(reference.messageId) ??
			(await message.channel.messages
				.fetch({ message: reference.messageId, cache: false })
				.catch((error: unknown) => {
					// A deleted ancestor is normal; a transient replay failure must not lose reply eligibility.
					if (
						!replay ||
						(error instanceof DiscordAPIError && error.code === 10008)
					)
						return null;
					throw error;
				}));
		if (
			!parent ||
			parent.channelId !== message.channelId ||
			parent.type === MessageType.ThreadStarterMessage
		)
			break;
		if (messages.length === 0) {
			replyToConnector =
				isExternalAgentAuthor(
					parent,
					botId,
					config.externalAgentBotId,
					config.connector?.room,
				) && hasExternalAgentMarker(parent.content);
			isReplyToBot = parent.author.id === botId && !replyToConnector;
		}
		messages.push(toObservedMessage(parent, config, botId));
		reference = parent.type === MessageType.Reply ? parent.reference : null;
	}

	messages.reverse();
	return { isReplyToBot, replyToConnector, messages };
}

export async function readDiscordMessageContext(
	message: Message,
	replies: DiscordReplyContext,
	recentLimit: number,
	botId: string,
	config: DiscaConfig,
): Promise<DiscordMessageContext> {
	const replyIds = new Set(replies.messages.map((item) => item.messageId));
	const recent = await readRecentMessages(
		message,
		recentLimit,
		replyIds,
		botId,
		config,
	);
	const handles: Record<string, DiscordMessageHandle> = {
		[message.id]: { channelId: message.channelId, messageId: message.id },
	};
	const lines: DiscordContextLine[] = [];
	for (const item of recent) {
		handles[item.messageId] = {
			channelId: message.channelId,
			messageId: item.messageId,
		};
		lines.push({ ...item, kind: "recent" });
	}
	for (const item of replies.messages) {
		handles[item.messageId] = {
			channelId: message.channelId,
			messageId: item.messageId,
		};
		lines.push({ ...item, kind: "reply" });
	}
	return { lines, handles };
}

async function readRecentMessages(
	message: Message,
	limit: number,
	excludedIds: ReadonlySet<string>,
	botId: string,
	config: DiscaConfig,
): Promise<ObservedMessage[]> {
	if (limit === 0) return [];
	const fetched = await message.channel.messages
		.fetch({
			before: message.id,
			limit: Math.min(100, limit + excludedIds.size),
		})
		.catch(() => null);
	if (!fetched) return [];
	return [...fetched.values()]
		.filter(
			(item) =>
				!excludedIds.has(item.id) &&
				item.type !== MessageType.ThreadStarterMessage &&
				(item.author.id !== botId ||
					(isExternalAgentAuthor(
						item,
						botId,
						config.externalAgentBotId,
						config.connector?.room,
					) &&
						hasExternalAgentMarker(item.content))),
		)
		.sort((left, right) => left.createdTimestamp - right.createdTimestamp)
		.slice(-limit)
		.map((item) => toObservedMessage(item, config, botId));
}

export function toObservedMessage(
	message: Message,
	config: DiscaConfig,
	botId: string,
): ObservedMessage {
	const sibling = discordSibling(
		message,
		botId,
		config.externalAgentBotId,
		config.connector?.room,
	);
	const senderName =
		sibling?.name ??
		(sanitizeDiscordLabel(
			message.member?.displayName ||
				message.author.displayName ||
				message.author.username,
		) ||
			"Unknown user");
	const text =
		message.type === MessageType.UserJoin
			? "[Joined the server]"
			: humanizeDiscordText(message, sibling?.content ?? message.content)
					.replace(/\s+/gu, " ")
					.trim();
	const attachments = [...message.attachments.values()]
		.slice(0, 3)
		.map((attachment, index) => {
			const name =
				sanitizeDiscordLabel(attachment.name || "attachment") || "attachment";
			const path = findCachedDiscordAttachmentPath(
				config.assetsDir,
				message.id,
				message.createdAt,
				index,
				{
					url: attachment.url,
					name,
					contentType: sanitizeDiscordLabel(attachment.contentType || ""),
					size: attachment.size,
				},
			);
			return path ? `${name} at ${path}` : name;
		});
	const body = [
		text,
		stickerText(message),
		attachments.length > 0 ? `[attached: ${attachments.join("; ")}]` : "",
	]
		.filter(Boolean)
		.join(" ");
	return {
		messageId: message.id,
		senderName,
		body: truncate(body || "[No text]", 1_000),
	};
}

function truncate(value: string, limit: number): string {
	if (value.length <= limit) return value;
	return `${value.slice(0, limit - 1).trimEnd()}…`;
}
