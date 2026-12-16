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
const MAX_HISTORY_PAGES = 8;
const DISCORD_EPOCH = 1420070400000n;
const LARGE_GAP_MS = 60 * 60 * 1000;

function snowflakeTimestamp(id: string): number {
	return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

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
	const cached = channel.messages.cache.get(id);
	if (cached && cached.channelId === channel.id && !cached.partial) {
		return cached;
	}
	try {
		return await channel.messages.fetch({
			message: id,
			cache: true,
			force: false,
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

async function historyBackward(
	channel: TextBasedChannel,
	stopAtOrBeforeId: string | null,
	snapshot: number,
	maxPages: number,
): Promise<Message[]> {
	const collected: Message[] = [];
	const stopFloor = stopAtOrBeforeId ? BigInt(stopAtOrBeforeId) : null;
	// Discord's before cursor is exclusive. Include the entire dispatch millisecond.
	let before = ((BigInt(snapshot + 1) - DISCORD_EPOCH) << 22n).toString();
	for (let pages = 0; pages < maxPages; pages++) {
		const page = await channel.messages.fetch({
			before,
			limit: PAGE,
			cache: false,
		});
		let reachedFloor = false;
		for (const item of page.values()) {
			if (stopFloor !== null && BigInt(item.id) <= stopFloor) {
				reachedFloor = true;
				continue;
			}
			if (item.createdTimestamp <= snapshot) collected.push(item);
		}
		const oldest = page.last();
		if (!oldest || reachedFloor || page.size < PAGE) break;
		before = oldest.id;
	}
	collected.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
	return collected;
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
	const newestId = requests.reduce(
		(max, item) => (BigInt(item.id) > BigInt(max) ? item.id : max),
		anchor.id,
	);
	if (channel.isThread()) {
		const recent = await historyBackward(
			channel,
			null,
			snapshot,
			MAX_HISTORY_PAGES,
		);
		for (const item of recent) entries.set(item.id, item);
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
		if (anchor.id !== rootId) {
			for await (const { id, parent } of replyAncestors(anchor)) {
				if (parent) entries.set(id, parent);
				if (id === rootId || id === first) break;
			}
		}
		// Saved IDs bridge gaps left by deleted tracked replies.
		const members = new Set([first, ...entries.keys(), ...trackedIds]);
		const gapMs = snowflakeTimestamp(newestId) - snowflakeTimestamp(first);
		const ingestItem = (item: Message) => {
			const ref = replyReference(item);
			if (members.has(item.id) || (ref && members.has(ref))) {
				entries.set(item.id, item);
				members.add(item.id);
			}
		};
		if (gapMs > LARGE_GAP_MS) {
			const recent = await historyBackward(
				channel,
				first,
				snapshot,
				MAX_HISTORY_PAGES,
			);
			for (const item of recent) ingestItem(item);
		} else {
			const forwardBudget = Math.floor(MAX_HISTORY_PAGES / 2);
			let lastSeenId = first;
			let pagesUsed = 0;
			let reachedEnd = false;
			let after = first;
			while (pagesUsed < forwardBudget) {
				pagesUsed++;
				const page = await channel.messages.fetch({
					after,
					limit: PAGE,
					cache: false,
				});
				for (const item of [...page.values()].reverse()) {
					if (item.createdTimestamp > snapshot) {
						reachedEnd = true;
						break;
					}
					after = item.id;
					lastSeenId = item.id;
					ingestItem(item);
				}
				if (reachedEnd || page.size < PAGE) {
					reachedEnd = true;
					break;
				}
			}
			if (!reachedEnd) {
				const remainingPages = MAX_HISTORY_PAGES - pagesUsed;
				if (remainingPages > 0) {
					const recent = await historyBackward(
						channel,
						lastSeenId,
						snapshot,
						remainingPages,
					);
					for (const item of recent) ingestItem(item);
				}
			}
		}
	}
	return [...entries.values()]
		.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))
		.map(messageRecord);
}
