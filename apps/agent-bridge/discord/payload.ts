import { textAfterMention } from "./mentions.ts";
import type { ChannelMessage } from "./types.ts";

export interface CallbackInstructions {
	replyUrl: string;
	reactUrl: string;
	expiresAt: Date | null;
	maxPosts: number;
	textLimit: number;
}

export interface OutboundMail {
	to: string;
	subject: string;
	text: string;
}

interface TaskContext {
	linkOwnerId: string;
	channelName: string;
	parent: ChannelMessage | null;
	burst: readonly ChannelMessage[];
	tail: readonly ChannelMessage[];
	label: string | null;
	callback: CallbackInstructions | null;
}

export interface BridgePayload extends TaskContext {
	username: string;
	userId: string;
	messageLink: string;
	timestamp: Date;
	instruction: string;
	taggedMessage: string;
	subject: string;
	requests: readonly ChannelMessage[];
	conversation: readonly ChannelMessage[] | null;
}

export interface PayloadInput extends TaskContext {
	trigger: ChannelMessage;
	botId: string;
	followups?: readonly ChannelMessage[];
	conversation?: readonly ChannelMessage[] | null;
}

// Preserve datetime.isoformat() on the wire, including its six-digit fractional seconds.
export function iso(date: Date): string {
	return date
		.toISOString()
		.replace(/\.000Z$/, "+00:00")
		.replace(/Z$/, "000+00:00");
}

function singleLine(text: string): string {
	return text.trim().replace(/\s+/gu, " ");
}

function truncate(text: string, limit: number): string {
	const points = Array.from(text);
	return points.length <= limit
		? text
		: points
				.slice(0, limit - 3)
				.join("")
				.trimEnd() + "...";
}

function displayName(name: string): string {
	return singleLine(name).replace(/^@+/, "") || "unknown";
}

export function buildPayload(input: PayloadInput): BridgePayload {
	const { trigger, botId, linkOwnerId, parent, burst, tail, label, callback } =
		input;
	const channelName =
		singleLine(input.channelName).replace(/^#+/, "") || "channel";
	const username = displayName(trigger.authorName);
	const instruction =
		textAfterMention(trigger.content, botId) ?? trigger.content.trim();
	const summary = truncate(singleLine(instruction) || "(no text)", 48);
	const channel = channelName.trim().replace(/^#+/, "") || "channel";
	const user = username.trim().replace(/^@+/, "") || "user";
	return {
		linkOwnerId,
		channelName,
		username,
		instruction,
		parent,
		burst,
		tail,
		label,
		callback,
		userId: trigger.authorId,
		messageLink: trigger.jumpUrl,
		timestamp: trigger.createdAt,
		taggedMessage: trigger.content.trim() ? trigger.content : "(no text)",
		requests: [trigger, ...(input.followups ?? [])],
		conversation: input.conversation ?? null,
		subject: truncate(`[Discord] #${channel} @${user}: ${summary}`, 140),
	};
}

function render(message: ChannelMessage): string {
	const text = message.content.trim() ? message.content : "(no text)";
	return `[${iso(message.createdAt)}] @${displayName(message.authorName)}: ${text}`;
}

function renderCallback(callback: CallbackInstructions | null): string {
	const heading = "--- Reply to Discord ---";
	if (!callback) {
		return (
			heading +
			"\nnot configured (set CALLBACK_BASE_URL to an https address the bot can reach)"
		);
	}
	const { expiresAt, maxPosts, textLimit, replyUrl, reactUrl } = callback;
	const lifetime = expiresAt
		? `This link expires at ${iso(expiresAt)}.`
		: "This link does not expire.";
	const header = "  -H 'content-type: application/json' \\";
	return [
		heading,
		`${lifetime} It allows ${maxPosts} ${maxPosts === 1 ? "post" : "posts"}.`,
		"Each post replies to the first request in this handoff. A reaction does not use a post.",
		`Text limit: ${textLimit} characters. Discord messages are capped at 2000; the bridge splits longer text.`,
		"Mentions are not pinged.",
		`curl -sS -X POST '${replyUrl}' \\`,
		header,
		`  -d '{"text":"your reply"}'`,
		'JSON: {"text":"..."}',
		'Optional reaction on the same call: {"text":"...","reaction":"👀"}',
		"Allowed emoji: 👀 ✅ ❌ ⏳ 👍",
		`curl -sS -X POST '${reactUrl}' \\`,
		header,
		`  -d '{"emoji":"👀"}'`,
	].join("\n");
}

function renderRequests(payload: BridgePayload): string[] {
	if (!payload.conversation && payload.requests.length <= 1) {
		return ["--- Tagged message ---", payload.taggedMessage];
	}
	return [
		"--- Requests (oldest first; reply and reaction anchor: first request) ---",
		...payload.requests.map(
			(item) =>
				`${render(item)}\nDiscord user id: ${item.authorId}. ${item.jumpUrl}`,
		),
	];
}

function renderContext(payload: BridgePayload): string[] {
	if (payload.conversation) {
		return [
			"--- Conversation (oldest first; context only) ---",
			...payload.conversation.map((item) => {
				const reply = item.replyToMessageId
					? `, reply to ${item.replyToMessageId}`
					: "";
				return `Message ${item.id}${reply}: ${render(item)}`;
			}),
		];
	}
	return [
		"--- Parent ---",
		payload.parent ? render(payload.parent) : "not a reply",
		"",
		"--- Burst (same author, chronological) ---",
		payload.burst.map(render).join("\n") || "none",
		"",
		"--- Earlier channel (not part of the burst) ---",
		payload.tail.map(render).join("\n") || "none",
	];
}

export function renderTask(payload: BridgePayload): string {
	return [
		`Channel: #${payload.channelName}`,
		`Discord username: ${payload.username}`,
		`Discord user id: ${payload.userId}`,
		`Message link: ${payload.messageLink}`,
		`Timestamp: ${iso(payload.timestamp)}`,
		`Label: ${payload.label || "default"}`,
		"",
		renderCallback(payload.callback),
		"",
		...renderRequests(payload),
		"",
		...renderContext(payload),
		"",
	].join("\n");
}

function jsonMessage(item: ChannelMessage) {
	return {
		message_id: item.id,
		user_id: item.authorId,
		username: item.authorName,
		message_link: item.jumpUrl,
		timestamp: iso(item.createdAt),
		text: item.content,
		reply_to_message_id: item.replyToMessageId ?? null,
		author_is_bot: item.authorIsBot ?? false,
	};
}

export function toJson(payload: BridgePayload) {
	const { callback } = payload;
	return {
		subject: payload.subject,
		channel: payload.channelName,
		username: payload.username,
		user_id: payload.userId,
		message_link: payload.messageLink,
		timestamp: iso(payload.timestamp),
		label: payload.label || "default",
		instruction: payload.instruction,
		tagged_message: payload.taggedMessage,
		requests: payload.requests.map(jsonMessage),
		conversation: payload.conversation?.map(jsonMessage) ?? null,
		parent: payload.parent ? render(payload.parent) : null,
		burst: payload.burst.map(render),
		earlier: payload.tail.map(render),
		callback: callback && {
			reply_url: callback.replyUrl,
			react_url: callback.reactUrl,
			expires_at: callback.expiresAt ? iso(callback.expiresAt) : null,
			max_posts: callback.maxPosts,
			text_limit: callback.textLimit,
			text: renderTask(payload),
		},
	};
}
