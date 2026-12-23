import {
	ChannelType,
	DiscordAPIError,
	HTTPError,
	MessageType,
	PermissionFlagsBits,
	type Client,
	type Message,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import type { DiscordThreadSeedPost } from "../contracts.ts";
import { discordSurfaceAllowed } from "../policy.ts";
import { humanizeDiscordText, sanitizeDiscordLabel } from "../sanitize.ts";
import { discordSibling } from "../sibling.ts";
import {
	compareSnowflakes,
	listDiscordThreads,
	type DiscordThreadListing,
	type DiscordThreadStatus,
	type DiscordThreadSummary,
} from "./thread-listing.ts";

interface DiscordThreadPost {
	id: string;
	author: string;
	text: string;
	receivedAt: string;
}

export interface DiscordThreadTransport {
	requireParent(parentChannelId: string): Promise<void>;
	prepare(
		parentChannelId: string,
		sourceMessageId: string,
		bringMessageIds: readonly string[],
	): Promise<DiscordThreadSeedPost[]>;
	prepareAdopt?(
		parentChannelId: string,
		threadId: string,
		beforeMessageId: string,
	): Promise<{ name: string; seed: DiscordThreadSeedPost[] }>;
	/** Check the write guard after any preflight reads and immediately before sending. */
	create(
		parentChannelId: string,
		sourceMessageId: string,
		name: string,
		assertMayWrite: () => void,
	): Promise<void>;
	recover(
		parentChannelId: string,
		sourceMessageId: string,
		name: string,
	): Promise<boolean>;
	open(
		parentChannelId: string,
		threadId: string,
		text: string,
		nonce: string,
		assertMayWrite: () => void,
	): Promise<{ id: string; receivedAt: string }>;
	verifyOpener?(
		parentChannelId: string,
		threadId: string,
		openerId: string,
		expectedText: string,
	): Promise<{ id: string; receivedAt: string }>;
	list(
		parentChannelId: string,
		managedIds: ReadonlySet<string>,
		input: DiscordThreadListing,
		signal: AbortSignal,
	): Promise<{ threads: DiscordThreadSummary[]; next?: string }>;
	read(
		parentChannelId: string,
		threadId: string,
		before?: string,
	): Promise<{
		thread: DiscordThreadStatus;
		posts: DiscordThreadPost[];
		next?: string;
	}>;
}

/** A rejected Discord write is not the same as an unobserved REST outcome. */
export class DiscordThreadWriteRejected extends Error {}

const PAGE_SIZE = 20;

export class LiveDiscordThreads implements DiscordThreadTransport {
	private readonly client: Client;
	private readonly config: DiscaConfig;

	constructor(client: Client, config: DiscaConfig) {
		this.client = client;
		this.config = config;
	}

	async requireParent(parentChannelId: string): Promise<void> {
		await this.parent(parentChannelId);
	}

	async prepare(
		parentId: string,
		sourceId: string,
		bringIds: readonly string[],
	): Promise<DiscordThreadSeedPost[]> {
		const parent = await this.parent(parentId, "history");
		if (await this.fetchThreadCandidate(sourceId)) {
			throw new Error(
				"This parent message already has a Discord thread; it was not adopted.",
			);
		}
		const message = await parent.messages.fetch({
			message: sourceId,
			force: true,
		});
		if (message.channelId !== parentId || message.system || message.hasThread) {
			throw new Error("This Discord message cannot start a public thread.");
		}
		const ids = [...new Set([sourceId, ...bringIds])].sort(compareSnowflakes);
		return await Promise.all(
			ids.map(async (id) => {
				const source =
					id === sourceId
						? message
						: await parent.messages.fetch({ message: id, force: true });
				if (source.channelId !== parentId || source.system)
					throw new Error(
						"Only messages in this parent channel can be brought into the thread.",
					);
				return discordThreadSeedPost(source, {
					channelId: parentId,
					channelName: parent.name,
					ownerId: this.config.ownerId,
					botId: this.client.user?.id,
					externalAgentBotId: this.config.externalAgentBotId,
					connectorRoom: this.config.connector?.room,
				});
			}),
		);
	}

	async prepareAdopt(
		parentId: string,
		threadId: string,
		beforeMessageId: string,
	): Promise<{ name: string; seed: DiscordThreadSeedPost[] }> {
		const parent = await this.parent(parentId, "history");
		const thread = await this.publicThread(
			parentId,
			threadId,
			"history",
			false,
		);
		const starter = await thread.fetchStarterMessage().catch(() => null);
		const prior = await thread.messages.fetch({
			before: beforeMessageId,
			limit: 12,
			cache: false,
		});
		const collected = new Map<string, Message>();
		if (
			starter &&
			starter.channelId === parentId &&
			!starter.system &&
			starter.id !== beforeMessageId
		) {
			collected.set(starter.id, starter);
		}
		for (const message of prior.values()) {
			if (
				message.channelId !== threadId ||
				message.system ||
				message.type === MessageType.ThreadStarterMessage
			)
				continue;
			if (message.id === beforeMessageId || collected.has(message.id)) continue;
			collected.set(message.id, message);
		}
		const ordered = [...collected.values()].sort((left, right) =>
			compareSnowflakes(left.id, right.id),
		);
		const seed = ordered.map((message) =>
			discordThreadSeedPost(message, {
				channelId: message.channelId,
				channelName: message.channelId === parentId ? parent.name : thread.name,
				ownerId: this.config.ownerId,
				botId: this.client.user?.id,
				externalAgentBotId: this.config.externalAgentBotId,
				connectorRoom: this.config.connector?.room,
			}),
		);
		return { name: sanitizeDiscordLabel(thread.name) || "thread", seed };
	}

	async create(
		parentId: string,
		sourceId: string,
		name: string,
		assertMayWrite: () => void,
	): Promise<void> {
		const parent = await this.parent(parentId).catch(() => {
			throw new DiscordThreadWriteRejected(
				"The Discord parent became unavailable before thread creation.",
			);
		});
		assertMayWrite();
		const thread = await writeToDiscord("thread creation", () =>
			parent.threads.create({
				name,
				startMessage: sourceId,
				autoArchiveDuration: 60,
			}),
		);
		if (
			thread.type !== ChannelType.PublicThread ||
			thread.parentId !== parentId ||
			thread.id !== sourceId ||
			thread.ownerId !== this.client.user?.id
		) {
			throw new Error(
				"Discord returned a thread outside the expected public parent.",
			);
		}
	}

	async recover(
		parentId: string,
		sourceId: string,
		name: string,
	): Promise<boolean> {
		await this.parent(parentId);
		const thread = await this.fetchThreadCandidate(sourceId);
		return (
			thread?.type === ChannelType.PublicThread &&
			thread.parentId === parentId &&
			thread.ownerId === this.client.user?.id &&
			thread.name === name
		);
	}

	async open(
		parentId: string,
		threadId: string,
		text: string,
		nonce: string,
		assertMayWrite: () => void,
	) {
		const thread = await this.publicThread(
			parentId,
			threadId,
			"view",
			true,
		).catch(() => {
			throw new DiscordThreadWriteRejected(
				"The Discord thread became unavailable before posting its opener.",
			);
		});
		assertMayWrite();
		const sent = await writeToDiscord("thread opener", () =>
			thread.send({
				content: text,
				nonce,
				enforceNonce: true,
				allowedMentions: { parse: [], repliedUser: false },
			}),
		);
		if (
			sent.channelId !== threadId ||
			sent.author.id !== this.client.user?.id
		) {
			throw new Error(
				"Discord returned an opener outside the expected thread.",
			);
		}
		return { id: sent.id, receivedAt: sent.createdAt.toISOString() };
	}

	async list(
		parentId: string,
		managedIds: ReadonlySet<string>,
		input: DiscordThreadListing,
		signal: AbortSignal,
	) {
		const parent = await this.parent(parentId, "history");
		return await listDiscordThreads(
			this.client,
			parent,
			managedIds,
			input,
			signal,
		);
	}

	async read(parentId: string, threadId: string, before?: string) {
		const thread = await this.publicThread(parentId, threadId, "history");
		if (thread.archived === null)
			throw new Error(
				"Discord did not report whether this thread is archived.",
			);
		const messages = await thread.messages.fetch({
			limit: PAGE_SIZE,
			...(before === undefined ? {} : { before }),
			cache: false,
		});
		const page = [...messages.values()].sort((left, right) =>
			compareSnowflakes(left.id, right.id),
		);
		const next = page.length === PAGE_SIZE ? page[0]?.id : undefined;
		const posts = page
			.filter(
				(message) =>
					message.channelId === threadId &&
					!message.system &&
					message.type !== MessageType.ThreadStarterMessage,
			)
			.map((message) => formatThreadPost(message));
		const status: DiscordThreadStatus = {
			id: thread.id,
			name: sanitizeDiscordLabel(thread.name),
			status: thread.archived ? "archived" : "active",
		};
		return { thread: status, posts, ...(next === undefined ? {} : { next }) };
	}

	async verifyOpener(
		parentId: string,
		threadId: string,
		openerId: string,
		expectedText: string,
	) {
		const thread = await this.publicThread(parentId, threadId, "history", true);
		const opener = await thread.messages.fetch({
			message: openerId,
			force: true,
			cache: false,
		});
		if (
			opener.channelId !== threadId ||
			opener.id !== openerId ||
			opener.author.id !== this.client.user?.id ||
			opener.webhookId ||
			opener.content !== expectedText
		) {
			throw new Error(
				"That message does not match the unconfirmed Discord opener.",
			);
		}
		return { id: opener.id, receivedAt: opener.createdAt.toISOString() };
	}

	private async parent(id: string, access: "view" | "history" = "view") {
		if (!this.client.isReady()) throw new Error("Discord is not connected.");
		if (!discordSurfaceAllowed(this.config, id, false))
			throw new Error("This Discord parent is not allowed.");
		const channel = await this.client.channels.fetch(id, { force: true });
		if (channel?.type !== ChannelType.GuildText || channel.id !== id) {
			throw new Error(
				"This action needs a regular Discord server text channel.",
			);
		}
		const permissions = channel.permissionsFor(this.client.user);
		if (
			!permissions?.has(PermissionFlagsBits.ViewChannel) ||
			(access === "history" &&
				!permissions.has(PermissionFlagsBits.ReadMessageHistory))
		) {
			throw new Error(
				"The bot lacks access to this Discord parent or its message history.",
			);
		}
		return channel;
	}

	private async publicThread(
		parentId: string,
		threadId: string,
		access: "view" | "history" = "view",
		requireBotOwner = false,
	) {
		if (this.config.excludedChannelIds.has(threadId))
			throw new Error("This Discord thread destination is excluded.");
		await this.parent(parentId, access);
		const thread = await this.fetchThreadCandidate(threadId);
		if (
			thread?.type !== ChannelType.PublicThread ||
			thread.parentId !== parentId ||
			thread.id !== threadId ||
			(requireBotOwner && thread.ownerId !== this.client.user?.id)
		) {
			throw new Error("This managed public Discord thread is unavailable.");
		}
		return thread;
	}

	private async fetchThreadCandidate(id: string) {
		try {
			return await this.client.channels.fetch(id, { force: true });
		} catch (error) {
			if (error instanceof DiscordAPIError && error.code === 10003) return null;
			throw error;
		}
	}
}

async function writeToDiscord<T>(
	effect: string,
	write: () => Promise<T>,
): Promise<T> {
	try {
		return await write();
	} catch (error) {
		if (
			(error instanceof DiscordAPIError || error instanceof HTTPError) &&
			error.status >= 400 &&
			error.status < 500
		) {
			throw new DiscordThreadWriteRejected(`Discord rejected the ${effect}.`);
		}
		throw new Error(`Discord ${effect} outcome is uncertain.`);
	}
}

function formatThreadPost(
	message: Message,
	content = message.content,
): DiscordThreadPost {
	const text = humanizeDiscordText(message, content).trim();
	const attachments = [...message.attachments.values()]
		.slice(0, 4)
		.map(
			(item) =>
				`[attachment: ${sanitizeDiscordLabel(item.name || "file").slice(0, 120)}]`,
		);
	return {
		id: message.id,
		author: sanitizeDiscordLabel(
			message.member?.displayName ||
				message.author.displayName ||
				message.author.username,
		),
		text:
			(
				text.slice(0, 2000) +
				(attachments.length ? `\n${attachments.join("\n")}` : "")
			).trim() || "[No text]",
		receivedAt: message.createdAt.toISOString(),
	};
}

/** Classify selected posts from Discord's author fields, not a display name or quoted claim. */
function discordThreadSeedPost(
	message: Message,
	parent: {
		channelId: string;
		channelName: string;
		ownerId: string | undefined;
		botId: string | undefined;
		externalAgentBotId: string | undefined;
		connectorRoom?: string | undefined;
	},
): DiscordThreadSeedPost {
	const { author } = message;
	const sibling = discordSibling(
		message,
		parent.botId,
		parent.externalAgentBotId,
		parent.connectorRoom,
	);
	const post = formatThreadPost(message, sibling?.content);
	const base = {
		id: post.id,
		channelId: parent.channelId,
		channelLabel: sanitizeDiscordLabel(parent.channelName),
		audience: "room" as const,
		receivedAt: post.receivedAt,
		senderName: post.author,
		text: post.text,
	};
	if (sibling)
		return {
			...base,
			actorId: author.id,
			actor: "sibling",
			senderName: sibling.name,
		};
	if (message.webhookId)
		return { ...base, senderName: `${base.senderName} (Discord webhook)` };
	if (!author.bot)
		return {
			...base,
			actorId: author.id,
			actor: author.id === parent.ownerId ? "owner" : "participant",
		};
	if (author.id === parent.botId)
		return { ...base, actorId: author.id, authoredByAgent: true };
	return {
		...base,
		actorId: author.id,
		senderName: `${base.senderName} (Discord bot)`,
	};
}
