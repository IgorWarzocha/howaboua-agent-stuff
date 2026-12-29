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

type ObservedMessage = Omit<DiscordContextLine, "kind">;

export function discordReply(message: Message): DiscordContextLine["reply"] {
	if (message.type !== MessageType.Reply) return;
	const ref = message.reference;
	return ref?.messageId &&
		(!ref.channelId || ref.channelId === message.channelId)
		? { parentId: ref.messageId }
		: { missing: "unavailable" };
}

export interface DiscordMessageContext {
	lines: DiscordContextLine[];
	handles: Readonly<Record<string, DiscordMessageHandle>>;
}

interface DiscordReplyContext {
	reply: DiscordContextLine["reply"];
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
	const root = { reply: discordReply(message) };
	let child: Pick<ObservedMessage, "reply"> = root;
	let isReplyToBot = false;
	let replyToConnector = false;

	while (child.reply && "parentId" in child.reply) {
		replay?.signal?.throwIfAborted();
		const id = child.reply.parentId;
		if (messages.length === 4 && !seen.has(id)) {
			child.reply = { parentId: id, truncated: true };
			break;
		}
		if (seen.has(id)) {
			child.reply = { missing: "truncated" };
			break;
		}
		seen.add(id);
		const parent =
			replay?.page?.get(id) ??
			(await message.channel.messages
				.fetch({ message: id, cache: false })
				.catch((error: unknown) => {
					// Replay retries transient errors so we don't lose reply eligibility.
					const code =
						error instanceof DiscordAPIError ? error.code : undefined;
					if (code === 10008) child.reply = { missing: "deleted" };
					else if (code === 50001 || code === 50013)
						child.reply = { missing: "inaccessible" };
					else if (replay) throw error;
					else child.reply = { missing: "unavailable" };
					return null;
				}));
		if (
			!parent ||
			parent.id !== id ||
			parent.channelId !== message.channelId ||
			parent.type === MessageType.ThreadStarterMessage
		) {
			if (parent) child.reply = { missing: "unavailable" };
			break;
		}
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
		const observed = toObservedMessage(
			parent,
			config,
			botId,
			messages.length === 0,
		);
		messages.push(observed);
		child = observed;
	}

	messages.reverse();
	return { reply: root.reply, isReplyToBot, replyToConnector, messages };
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
	directParent = false,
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
			: humanizeDiscordText(
					message,
					sibling?.content ?? message.content,
				).trim();
	const attachments = [...message.attachments.values()].map(
		(attachment, index) => {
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
			return { name, localPath: path };
		},
	);
	const body = [
		directParent ? text : text.replace(/\s+/gu, " "),
		stickerText(message),
	]
		.filter(Boolean)
		.join(" ");
	return {
		messageId: message.id,
		senderName,
		reply: discordReply(message),
		files: attachments,
		body: truncate(body || "[No text]", directParent ? 8_000 : 1_000),
	};
}

function truncate(value: string, limit: number): string {
	if (value.length <= limit) return value;
	return `${value.slice(0, limit - 1).trimEnd()}… [truncated]`;
}
