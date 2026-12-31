import { ChannelType, MessageType, type Message } from "discord.js";
import type { DiscordInboundTurn } from "../contracts.ts";
import type { DiscaConfig } from "../config.ts";
import type { DiscordActivityEvent } from "./activity.ts";
import {
	cacheDiscordAttachments,
	type DiscordAttachmentCandidate,
	type AttachmentCacheResult,
} from "./attachments.ts";
import {
	discordReply,
	readDiscordMessageContext,
	readDiscordReplyContext,
} from "./context.ts";
import { appendToDiscordLinksIndex, linksWithPreviews } from "./links.ts";
import { stickerPictures, stickerText } from "./stickers.ts";
import type { FindManagedThreadParent } from "../threads/managed-threads.ts";
import {
	discordPolicyChannelId,
	discordSurfaceAllowed,
	matchesDiscordWakePolicy,
} from "../policy.ts";
import { createWakeWordMatcher, type WakeWordPatterns } from "./wake-words.ts";
import {
	humanizeDiscordText,
	sanitizeDiscordLabel,
	sanitizeDiscordText,
} from "../sanitize.ts";
import { discordSibling, isExternalAgentAuthor } from "../sibling.ts";

/** Enough to know what a link is about. */
const PREVIEW = 200;

type EnqueueResult = "accepted" | "duplicate" | "full" | "paused";

export interface DiscordMessageIntakeOptions {
	config: DiscaConfig;
	botId: string;
	sessionMessages?: boolean;
	managedThreadParent?: FindManagedThreadParent | undefined;
	chatEnabled(): boolean;
	observe(event: DiscordActivityEvent): void;
	enqueue(turn: DiscordInboundTurn): EnqueueResult | Promise<EnqueueResult>;
	report(message: string, level: "info" | "warning" | "error"): void;
}

type MessageIntakeResult = EnqueueResult | "skipped";
type Activity = Omit<DiscordActivityEvent, "disposition">;
type NormalizedMessage =
	| { kind: "ignored" }
	| { kind: "blocked" | "paused"; activity: Activity }
	| { kind: "ready"; turn: DiscordInboundTurn; activity: Activity };

export function createDiscordMessageHandler(
	options: DiscordMessageIntakeOptions,
) {
	const readWakePatterns = createWakeWordMatcher(options.config);
	const live = async (
		message: Message,
		arrivedWhileOpen = options.chatEnabled(),
		forceDirected = false,
	): Promise<MessageIntakeResult> => {
		const normalized = await normalizeMessage(
			message,
			options,
			await readWakePatterns(),
			arrivedWhileOpen,
			undefined,
			forceDirected,
		);
		if (normalized.kind !== "ready") {
			if (normalized.kind !== "ignored") {
				options.observe({
					...normalized.activity,
					disposition: normalized.kind,
				});
			}
			return normalized.kind === "paused" ? "paused" : "skipped";
		}
		const { turn, activity } = normalized;
		const result = await options.enqueue(turn);
		if (result !== "duplicate") {
			options.observe({
				...activity,
				disposition:
					result === "accepted"
						? turn.cause === "directed"
							? "queued"
							: "ambient"
						: result,
			});
		}
		if (result === "full" && turn.cause === "directed" && options.chatEnabled())
			await replyQueueFull(message, options);
		return result;
	};
	const prepareCatchUp = async (
		message: Message,
		signal?: AbortSignal,
		page?: ReadonlyMap<string, Message>,
	) => {
		const normalized = await normalizeMessage(
			message,
			options,
			await readWakePatterns(),
			true,
			{ signal, page },
		);
		return normalized.kind === "ready" ? normalized.turn : undefined;
	};
	const shouldAdoptThread = async (
		message: Message,
		parentId: string,
	): Promise<{ adopt: boolean; forceDirected: boolean }> => {
		const identity = identifySender(message, options);
		if (!identity || identity.actor === "sibling")
			return { adopt: false, forceDirected: false };
		if (!isAllowedAuthor(message, options.config.allowedUserIds))
			return { adopt: false, forceDirected: false };
		const patterns = await readWakePatterns();
		const replies = await readDiscordReplyContext(
			message,
			options.botId,
			options.config,
		);
		const addressed =
			isUserJoin(message) ||
			isDirectedMessage(
				message,
				identity.content,
				replies,
				options,
				parentId,
				patterns.aliasPattern,
			);
		if (addressed) return { adopt: true, forceDirected: false };
		if (
			patterns.topicPattern &&
			matchesDiscordWakePolicy({
				isDm: false,
				channelId: parentId,
				channelPolicy: options.config.channelPolicy,
				allowedChannelIds: options.config.allowedChannelIds,
				excludedChannelIds: options.config.excludedChannelIds,
				mentioned: false,
				isReplyToBot: false,
				content: identity.content,
				aliasPattern: patterns.topicPattern,
			})
		) {
			return { adopt: true, forceDirected: false };
		}
		// A human-created thread started on the agent's own message is a direct continuation of that post.
		if (message.channel.type === ChannelType.PublicThread) {
			const starter = await message.channel
				.fetchStarterMessage()
				.catch(() => null);
			if (starter?.author.id === options.botId)
				return { adopt: true, forceDirected: true };
		}
		return { adopt: false, forceDirected: false };
	};
	return Object.assign(live, { prepareCatchUp, shouldAdoptThread });
}

type Replay = {
	signal?: AbortSignal | undefined;
	page?: ReadonlyMap<string, Message> | undefined;
};

async function normalizeMessage(
	message: Message,
	options: DiscordMessageIntakeOptions,
	patterns: WakeWordPatterns,
	arrivedWhileOpen: boolean,
	replay?: Replay,
	forceDirected = false,
): Promise<NormalizedMessage> {
	const { config, botId } = options;
	replay?.signal?.throwIfAborted();
	const policyChannelId = allowedMessageChannel(message, options);
	if (!policyChannelId) return { kind: "ignored" };
	const identity = identifySender(message, options);
	if (!identity) return { kind: "ignored" };
	const { actor, actorId, content, name } = identity;
	const human = actor !== "sibling";
	const label = channelLabel(message);
	const userJoin = isUserJoin(message);
	const text = userJoin ? "[Joined the server]" : messageText(message, content);
	const activity = messageActivity(message, label, name, text);
	if (human && !isAllowedAuthor(message, config.allowedUserIds))
		return { kind: "blocked", activity };
	const prepared = userJoin
		? { body: text, attachments: [] }
		: await prepareBodyAndAttachments(
				message,
				text,
				name,
				options,
				replay?.signal,
			);
	if (!arrivedWhileOpen || !options.chatEnabled())
		return { kind: "paused", activity };
	if (!prepared.body) return { kind: "blocked", activity };

	const replies = human
		? await readDiscordReplyContext(message, botId, config, replay)
		: undefined;
	let cause: DiscordInboundTurn["cause"] = "ambient";
	let wakeReason: DiscordInboundTurn["wakeReason"];
	if (forceDirected && human) {
		cause = "directed";
		wakeReason = "addressed";
	} else if (userJoin && human) {
		cause = "directed";
		wakeReason = "addressed";
	} else if (
		replies &&
		isDirectedMessage(
			message,
			content,
			replies,
			options,
			policyChannelId,
			patterns.aliasPattern,
		)
	) {
		cause = "directed";
		wakeReason = "addressed";
	} else if (
		replies &&
		patterns.topicPattern &&
		matchesDiscordWakePolicy({
			isDm: false,
			channelId: policyChannelId,
			channelPolicy: config.channelPolicy,
			allowedChannelIds: config.allowedChannelIds,
			excludedChannelIds: config.excludedChannelIds,
			mentioned: false,
			isReplyToBot: false,
			content,
			aliasPattern: patterns.topicPattern,
		})
	) {
		cause = "directed";
		wakeReason = "topic";
	}
	const recentLimit =
		!replay && !options.sessionMessages && cause === "directed"
			? config.recentContextMessages
			: 0;
	const context = replies
		? await readDiscordMessageContext(
				message,
				replies,
				recentLimit,
				botId,
				config,
			)
		: undefined;
	replay?.signal?.throwIfAborted();
	if (!options.chatEnabled()) return { kind: "paused", activity };
	return {
		kind: "ready",
		activity,
		turn: {
			id: message.id,
			cause,
			...(wakeReason ? { wakeReason } : {}),
			audience: message.guild ? "room" : "dm",
			actor,
			actorId,
			channelId: message.channelId,
			channelLabel: label,
			senderName: name,
			sourceMessageId: message.id,
			replyToMessageId: message.id,
			reply: replies?.reply ?? discordReply(message),
			body: prepared.body,
			...(!message.guild && actor === "owner" ? { ownerDmText: content } : {}),
			receivedAt: message.createdAt.toISOString(),
			context: context?.lines ?? [],
			attachments: prepared.attachments,
			handles: context?.handles ?? {},
		},
	};
}

function identifySender(
	message: Message,
	{ config, botId }: Pick<DiscordMessageIntakeOptions, "config" | "botId">,
):
	| {
			actor: DiscordInboundTurn["actor"];
			actorId?: string;
			name: string;
			content: string;
	  }
	| undefined {
	if (message.webhookId) return;
	const actorId = message.author.id;
	if (!message.author.bot) {
		return {
			actor: actorId === config.ownerId ? "owner" : "participant",
			actorId,
			name: senderName(message),
			content: sanitizeDiscordText(message.content),
		};
	}
	const sibling = discordSibling(
		message,
		botId,
		config.externalAgentBotId,
		config.connector?.room,
	);
	if (sibling) return { actor: "sibling", ...sibling };
}

type IntakeSurface = Pick<
	DiscordMessageIntakeOptions,
	"config" | "botId" | "managedThreadParent"
>;

export function allowedDiscordMessageSurface(
	message: Message,
	options: IntakeSurface,
): boolean {
	return allowedMessageChannel(message, options) !== undefined;
}

/** Return the allowed parent channel ID when an unmanaged public thread can be adopted for a human message. */
export function adoptablePublicThreadParent(
	message: Message,
	{ config, managedThreadParent }: IntakeSurface,
): string | undefined {
	if (!message.guild || message.author.bot || message.webhookId) return;
	if (
		(message.system && !isUserJoin(message)) ||
		message.type === MessageType.ThreadStarterMessage
	)
		return;
	if (message.channel.type !== ChannelType.PublicThread) return;
	if (managedThreadParent?.(message.channelId) !== undefined) return;
	if (config.excludedChannelIds.has(message.channelId)) return;
	const parentId = message.channel.parentId;
	if (
		!parentId ||
		!discordSurfaceAllowed(config, parentId, false, message.author.id)
	)
		return;
	return parentId;
}

function isUserJoin(message: Message): boolean {
	return message.type === MessageType.UserJoin;
}

function allowedMessageChannel(
	message: Message,
	{ config, botId, managedThreadParent }: IntakeSurface,
): string | undefined {
	// From-message threads share the starter's snowflake with a parent message.
	if (
		(message.system && !isUserJoin(message)) ||
		message.type === MessageType.ThreadStarterMessage
	)
		return;
	const id = discordPolicyChannelId(
		config,
		message.channel,
		managedThreadParent,
	);
	if (!id) return;
	if (!message.guild)
		return isAllowedAuthor(message, config.allowedUserIds) ? id : undefined;
	// Use the same room policy as history enrollment for the bridge.
	if (
		isExternalAgentAuthor(
			message,
			botId,
			config.externalAgentBotId,
			config.connector?.room,
		)
	)
		return discordSurfaceAllowed(config, id, false) ? id : undefined;
	if (
		!config.excludedChannelIds.has(id) &&
		(config.allowedChannelIds.size === 0 || config.allowedChannelIds.has(id))
	)
		return id;
}

export function isEligibleDiscordSender(
	message: Message,
	{ config, botId }: IntakeSurface,
): boolean {
	if (message.webhookId) return false;
	return message.author.bot
		? Boolean(
				discordSibling(
					message,
					botId,
					config.externalAgentBotId,
					config.connector?.room,
				),
			)
		: isAllowedAuthor(message, config.allowedUserIds);
}

export async function prepareDiscordMessageEdit(
	message: Message,
	options: DiscordMessageIntakeOptions,
) {
	const { config, botId } = options;
	if (message.system || !allowedDiscordMessageSurface(message, options))
		return undefined;
	const identity = identifySender(message, options);
	if (!identity)
		return isExternalAgentAuthor(
			message,
			botId,
			config.externalAgentBotId,
			config.connector?.room,
		)
			? { kind: "withdraw" as const }
			: undefined;
	if (
		identity.actor !== "sibling" &&
		!isAllowedAuthor(message, config.allowedUserIds)
	)
		return undefined;
	const text = messageText(message, identity.content);
	const { body, attachments } = await prepareBodyAndAttachments(
		message,
		text,
		identity.name,
		options,
	);
	return {
		kind: "revise" as const,
		...(!message.guild && identity.actor === "owner"
			? { ownerDmText: identity.content }
			: {}),
		body: body || "[No text]",
		attachments,
		siblingName: identity.actor === "sibling" ? identity.name : undefined,
	};
}

async function prepareBodyAndAttachments(
	message: Message,
	text: string,
	name: string,
	options: DiscordMessageIntakeOptions,
	signal?: AbortSignal,
) {
	const { cached, rejected } = await indexLinksAndCacheAttachments(
		message,
		text,
		options,
		name,
		signal,
	);
	reportRejectedAttachments(rejected, options);
	const previews = await cacheVideoPreviews(
		message,
		options.config,
		cached,
		rejected,
		signal,
	);
	const unavailable = rejected.map(({ url, name, reason }) => {
		const why =
			reason === "file is too large" ||
			reason === "message attachments are too large"
				? reason
				: "could not download";
		const preview = previews.originals.has(url)
			? "; still preview attached"
			: "";
		return `[File unavailable: ${JSON.stringify(sanitizeDiscordLabel(name).slice(0, 180))} (${why})${preview}]`;
	});
	const body = [appendEmbedContext(text, message), ...unavailable]
		.filter(Boolean)
		.join("\n");
	return {
		body: body || (cached.length > 0 ? "[No text]" : ""),
		attachments: [...cached, ...previews.cached],
	};
}

/** Ask Discord's media proxy for a bounded still, never the oversized video. */
async function cacheVideoPreviews(
	message: Message,
	config: DiscaConfig,
	cached: AttachmentCacheResult["cached"],
	rejected: AttachmentCacheResult["rejected"],
	signal?: AbortSignal,
) {
	const remaining =
		config.maxTotalAttachmentBytes > 0
			? config.maxTotalAttachmentBytes -
				cached.reduce((sum, file) => sum + file.size, 0)
			: 0;
	if (config.maxTotalAttachmentBytes > 0 && remaining <= 0)
		return { cached: [], originals: new Set<string>() };
	const tooLarge = new Set(
		rejected
			.filter(
				({ reason }) =>
					reason === "file is too large" ||
					reason === "message attachments are too large",
			)
			.map(({ url }) => url),
	);
	const originals = new Map<string, string>();
	const candidates: DiscordAttachmentCandidate[] = [];
	for (const attachment of message.attachments.values()) {
		if (
			!tooLarge.has(attachment.url) ||
			!attachment.contentType?.startsWith("video/") ||
			!attachment.proxyURL
		)
			continue;
		let proxy: URL;
		try {
			proxy = new URL(attachment.proxyURL);
		} catch {
			continue;
		}
		if (
			proxy.protocol !== "https:" ||
			proxy.hostname !== "media.discordapp.net"
		)
			continue;
		proxy.searchParams.set("format", "jpg");
		proxy.searchParams.set("width", "960");
		const name = `${sanitizeDiscordLabel(attachment.name).slice(0, 160)}.preview-${attachment.id}.jpg`;
		originals.set(name, attachment.url);
		candidates.push({
			url: proxy.href,
			name,
			contentType: "image/jpeg",
			size: 0,
			jpegPreview: true,
		});
	}
	const perFile =
		config.maxAttachmentBytes > 0
			? Math.min(config.maxAttachmentBytes, 1024 * 1024)
			: 1024 * 1024;
	const previews = await cacheDiscordAttachments(
		{
			...config,
			maxAttachmentBytes: perFile,
			maxTotalAttachmentBytes: remaining,
		},
		message.id,
		message.createdAt,
		candidates,
		signal,
	);
	return {
		cached: previews.cached,
		originals: new Set(
			previews.cached.flatMap(({ name }) => {
				const original = originals.get(name);
				return original ? [original] : [];
			}),
		),
	};
}

async function indexLinksAndCacheAttachments(
	message: Message,
	content: string,
	{ config, report }: Pick<DiscordMessageIntakeOptions, "config" | "report">,
	name: string,
	signal?: AbortSignal,
): Promise<AttachmentCacheResult> {
	signal?.throwIfAborted();
	try {
		appendToDiscordLinksIndex({
			assetsDir: config.assetsDir,
			messageId: message.id,
			messageUrl: message.url,
			createdAt: message.createdAt,
			senderName: name,
			channelLabel: channelLabel(message),
			links: linksWithPreviews(content, message.embeds),
		});
	} catch (error) {
		report(
			`Could not index Discord links: ${error instanceof Error ? error.message : String(error)}`,
			"warning",
		);
	}
	return await cacheDiscordAttachments(
		config,
		message.id,
		message.createdAt,
		[
			...[...message.attachments.values()].map((attachment) => ({
				url: attachment.url,
				name:
					sanitizeDiscordLabel(attachment.name || "attachment") || "attachment",
				contentType: sanitizeDiscordLabel(attachment.contentType || ""),
				size: attachment.size,
			})),
			...stickerPictures(message),
		],
		signal,
	);
}

function messageText(message: Message, content: string): string {
	return [humanizeDiscordText(message, content).trim(), stickerText(message)]
		.filter(Boolean)
		.join("\n");
}

function isAllowedAuthor(
	message: Message,
	allowedUserIds: ReadonlySet<string>,
): boolean {
	return allowedUserIds.size === 0 || allowedUserIds.has(message.author.id);
}

function isDirectedMessage(
	message: Message,
	content: string,
	replies: Awaited<ReturnType<typeof readDiscordReplyContext>>,
	{ config, botId }: DiscordMessageIntakeOptions,
	policyChannelId: string,
	aliasPattern: RegExp | null,
): boolean {
	return matchesDiscordWakePolicy({
		isDm: !message.guild,
		channelId: policyChannelId,
		channelPolicy: config.channelPolicy,
		allowedChannelIds: config.allowedChannelIds,
		excludedChannelIds: config.excludedChannelIds,
		mentioned:
			(!replies.replyToConnector && message.mentions.users.has(botId)) ||
			content.includes(`<@${botId}>`) ||
			content.includes(`<@!${botId}>`),
		isReplyToBot: replies.isReplyToBot,
		content,
		aliasPattern,
	});
}

function messageActivity(
	message: Message,
	label: string,
	name: string,
	text: string,
): Activity {
	const media = message.attachments.size + message.embeds.length;
	const body = [text, media > 0 ? `[${media} attachment/embed]` : ""]
		.filter(Boolean)
		.join(" ");
	return {
		id: message.id,
		channelLabel: label,
		channelId: message.channelId,
		senderName: name,
		body: body || "[no text]",
		occurredAt: message.createdTimestamp,
	};
}

function senderName(message: Message): string {
	return (
		sanitizeDiscordLabel(
			message.member?.displayName ||
				message.author.displayName ||
				message.author.username,
		) || "Unknown user"
	);
}

function reportRejectedAttachments(
	rejected: AttachmentCacheResult["rejected"],
	options: DiscordMessageIntakeOptions,
): void {
	if (rejected.length === 0) return;
	const summary = rejected
		.map((item) => `${item.name}: ${item.reason}`)
		.join(", ");
	options.report(`Skipped Discord attachment. ${summary}`, "warning");
}

async function replyQueueFull(
	message: Message,
	options: DiscordMessageIntakeOptions,
): Promise<void> {
	await message
		.reply({
			content: "I am at capacity right now. Please try that again in a moment.",
			allowedMentions: { parse: [], repliedUser: false },
		})
		.catch((error: unknown) => {
			options.report(
				`Could not report a full Discord queue: ${error instanceof Error ? error.message : String(error)}`,
				"error",
			);
		});
}

function channelLabel(message: Message): string {
	if (!message.guild) return `DM with ${senderName(message)}`;
	const name =
		("name" in message.channel ? message.channel.name : null) ??
		"unknown-channel";
	const room = `#${sanitizeDiscordLabel(name)}`;
	return message.client.guilds.cache.size > 1
		? `${sanitizeDiscordLabel(message.guild.name)} ${room}`
		: room;
}

function appendEmbedContext(content: string, message: Message): string {
	const embeds = message.embeds
		.slice(0, 4)
		.map((embed) => {
			const title = sanitizeDiscordLabel(embed.title || "");
			const description = humanizeDiscordText(message, embed.description || "")
				.replace(/\s+/gu, " ")
				.trim()
				.slice(0, PREVIEW);
			// The link is in the message already.
			const url = embed.url?.trim() || "";
			return [title, description, content.includes(url) ? "" : url]
				.filter(Boolean)
				.join(" · ");
		})
		.filter(Boolean);
	if (embeds.length === 0) return content;
	return [content, ...embeds.map((embed) => `Preview: ${embed}`)]
		.filter(Boolean)
		.join("\n");
}
