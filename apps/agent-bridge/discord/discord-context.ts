import {
	ChannelType,
	DiscordAPIError,
	MessageType,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type Message,
	type TextBasedChannel,
} from "discord.js";
import type { ChannelMessage } from "./types.ts";

const PAGE = 100;

export function replyReference(message: Message): string | null {
	const ref = message.reference;
	return message.type === MessageType.Reply &&
		ref?.channelId === message.channelId &&
		ref.messageId &&
		BigInt(ref.messageId) < BigInt(message.id)
		? ref.messageId
		: null;
}

export function messageRecord(message: Message): ChannelMessage {
	return {
		id: message.id,
		authorId: message.author.id,
		authorName: message.author.username,
		content: message.content ?? "",
		createdAt: message.createdAt,
		jumpUrl: message.url,
		replyToMessageId: replyReference(message),
		authorIsBot: message.author.bot || message.webhookId != null,
	};
}

export function mayReadHistory(message: Message): boolean {
	if (!message.inGuild()) return false;
	const { channel, member, guild } = message;
	const bot = guild.members.me;
	if (!member || !bot || (channel.isThread() && !channel.parent)) return false;
	const read =
		PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory;
	return [member, bot].every((user) => channel.permissionsFor(user)?.has(read));
}

async function fetchMessage(
	channel: TextBasedChannel,
	id: string,
): Promise<Message | null> {
	try {
		return await channel.messages.fetch({
			message: id,
			cache: false,
			force: true,
		});
	} catch (error) {
		if (
			error instanceof DiscordAPIError &&
			error.code === RESTJSONErrorCodes.UnknownMessage
		)
			return null;
		throw error;
	}
}

export async function* replyAncestors(message: Message) {
	let cursor = message;
	while (true) {
		const id = replyReference(cursor);
		if (!id) return;
		const cached = message.channel.messages.cache.get(id);
		const parent =
			cached?.channelId === message.channelId && !cached.partial
				? cached
				: await fetchMessage(message.channel, id);
		// A deleted parent still identifies the last known link.
		yield { id, parent };
		if (!parent) return;
		cursor = parent;
	}
}

export async function recentHistory(
	message: Message,
	lookbackMs: number,
): Promise<ChannelMessage[]> {
	if (!mayReadHistory(message)) return [];
	const prior: ChannelMessage[] = [];
	const cutoff = message.createdTimestamp - lookbackMs;
	let before = message.id;
	while (prior.length < 300) {
		try {
			const page = await message.channel.messages.fetch({
				before,
				limit: PAGE,
				cache: false,
			});
			const oldest = page.last();
			prior.push(...page.map(messageRecord));
			if (!oldest || oldest.createdTimestamp <= cutoff || page.size < PAGE)
				break;
			before = oldest.id;
		} catch {
			console.warn("channel history failed channel=%s", message.channelId);
			break;
		}
	}
	return prior;
}

// Discord returns each page newest first, including when paging forward.
async function* history(
	channel: TextBasedChannel,
	after: string,
	snapshot: number,
) {
	while (true) {
		const page = await channel.messages.fetch({
			after,
			limit: PAGE,
			cache: false,
		});
		for (const item of [...page.values()].reverse()) {
			if (item.createdTimestamp > snapshot) return;
			after = item.id;
			yield item;
		}
		if (page.size < PAGE) return;
	}
}

export async function fullConversation(
	requests: Message[],
	rootId: string,
	trackedIds: ReadonlySet<string>,
): Promise<ChannelMessage[]> {
	const anchor = requests[0];
	const channel = anchor.channel;
	const snapshot = Date.now();
	const entries = new Map(requests.map((item) => [item.id, item]));
	if (channel.isThread()) {
		for await (const item of history(channel, "0", snapshot))
			entries.set(item.id, item);
		const existing = entries.get(channel.id);
		const parent = channel.parent;
		if (
			channel.type !== ChannelType.PrivateThread &&
			(parent?.type === ChannelType.GuildText ||
				parent?.type === ChannelType.GuildAnnouncement) &&
			(!existing || existing.type === MessageType.ThreadStarterMessage)
		) {
			const starter = await fetchMessage(parent, channel.id);
			if (starter) entries.set(starter.id, starter);
		}
	} else {
		const seed =
			anchor.id === rootId ? anchor : await fetchMessage(channel, rootId);
		let first = rootId;
		if (seed) {
			entries.set(seed.id, seed);
			for await (const { id, parent } of replyAncestors(seed)) {
				first = id;
				if (parent) entries.set(id, parent);
			}
		}
		// Saved IDs bridge gaps left by deleted tracked replies.
		const members = new Set([first, ...entries.keys(), ...trackedIds]);
		for await (const item of history(channel, first, snapshot)) {
			const ref = replyReference(item);
			if (members.has(item.id) || (ref && members.has(ref))) {
				entries.set(item.id, item);
				members.add(item.id);
			}
		}
	}
	return [...entries.values()]
		.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))
		.map(messageRecord);
}
