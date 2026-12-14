import { CallbackError, type CallbackStore } from "./callbacks.ts";
import type { RateLimiter } from "./rate-limit.ts";
import type { CallbackTicket, HttpResult } from "./types.ts";

export const RAW_BODY_LIMIT = 32 * 1024;
export const AGENT_POST_DENIED =
	"agent text posts are not allowed in this channel";
export const ALLOWED_EMOJI: ReadonlySet<string> = new Set([
	"👀",
	"✅",
	"❌",
	"⏳",
	"👍",
]);
export const EXTERNAL_AGENT_PREFIX = "[external Agent] ";
const discordLimit = 2000;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const namePattern = /[A-Za-z0-9][A-Za-z0-9 ._'-]{0,31}(?<! )/;
const labelPattern = /[A-Za-z0-9][A-Za-z0-9_-]{0,31}/;
const validName = new RegExp("^" + namePattern.source + "$");
export const AGENT_LABEL = new RegExp("^" + labelPattern.source + "$");
const marker = new RegExp(
	"^\\[(?:external (?:Agent|Clanker)|" +
		namePattern.source +
		"'s " +
		labelPattern.source +
		")\\](?:[ \t\r\n]|$)",
);

type Candidate = string | null | undefined;

export function agentName(...candidates: Candidate[]): string | null {
	return (
		candidates.find((name) => name != null && validName.test(name)) ?? null
	);
}

export function agentPrefix(
	label: Candidate,
	...candidates: Candidate[]
): string {
	const name = agentName(...candidates);
	if (!name || !label || !AGENT_LABEL.test(label)) return EXTERNAL_AGENT_PREFIX;
	return (
		"[" + name + "'s " + label.charAt(0).toUpperCase() + label.slice(1) + "] "
	);
}

export function isGatewayPost(content: string): boolean {
	return marker.test(content);
}

export function roomTextFits(text: string, prefix: string): boolean {
	return (
		!!text.trim() &&
		!loneSurrogate.test(text) &&
		prefix.length + text.length <= discordLimit
	);
}

function chunkReply(prefix: string, text: string): string[] {
	const room = discordLimit - prefix.length;
	if (room < 1) throw new RangeError("attribution exceeds the Discord limit");
	const chunks: string[] = [];
	let rest = text;
	while (rest.length > room) {
		// Discord counts UTF-16 units. Prefer a line break in the latter half by code point.
		let window = rest.slice(0, room);
		if (/[\uD800-\uDBFF]$/.test(window)) window = window.slice(0, -1);
		if (!window) throw new RangeError("no room for a reply character");
		const newline = window.lastIndexOf("\n");
		if (
			newline >= 0 &&
			[...window.slice(0, newline)].length >= Math.floor([...window].length / 2)
		) {
			chunks.push(prefix + window.slice(0, newline));
			rest = rest.slice(newline + 1);
		} else {
			chunks.push(prefix + window);
			rest = rest.slice(window.length);
		}
	}
	if (rest) chunks.push(prefix + rest);
	return chunks;
}

export class DiscordPostError extends Error {}
// A write may have reached Discord. Do not return its budget to the agent.
export class DiscordPostUnconfirmed extends DiscordPostError {}

export interface ReplyPoster {
	postChunks(
		channelId: string,
		messageId: string,
		chunks: readonly string[],
		onPost: (id: string) => void,
	): Promise<void>;
	addReaction(
		channelId: string,
		messageId: string,
		emoji: string,
	): Promise<void>;
}

interface CallbackOptions {
	store: CallbackStore;
	poster: ReplyPoster;
	limiter: RateLimiter;
	textLimit: number;
	allowsAgentPost: (channelId: string) => boolean;
	authorizeDm?: (ticket: CallbackTicket) => string | null;
}

function error(route: string, status: number, message: string): HttpResult {
	return { route, status, body: { error: message }, userId: "", channelId: "" };
}

function success(route: string, ticket: CallbackTicket): HttpResult {
	return {
		route,
		status: 200,
		userId: ticket.userId,
		channelId: ticket.channelId,
		body: { ok: true, posts_remaining: ticket.postsRemaining },
	};
}

export function logLine(result: HttpResult, byteCount: number): string {
	return (
		"callback route=" +
		result.route +
		" status=" +
		result.status +
		" user=" +
		(result.userId || "-") +
		" channel=" +
		(result.channelId || "-") +
		" bytes=" +
		byteCount
	);
}

type Fields =
	| { text: null; emoji: string }
	| { text: string; emoji: string | null };

function fields(route: string, raw: Buffer): Fields | HttpResult {
	let body: unknown;
	try {
		body = JSON.parse(
			new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw),
		);
	} catch {
		return error(route, 400, "invalid json");
	}
	if (!body || typeof body !== "object" || Array.isArray(body))
		return error(route, 400, "invalid json");
	let text: string | null = null;
	let value: unknown;
	if (route === "reply") {
		if (
			!("text" in body) ||
			typeof body.text !== "string" ||
			!body.text.trim()
		) {
			return error(route, 400, "text is required");
		}
		text = body.text;
		if (loneSurrogate.test(text)) return error(route, 400, "invalid json");
		if (!("reaction" in body) || body.reaction == null)
			return { text, emoji: null };
		value = body.reaction;
	} else {
		value = "emoji" in body ? body.emoji : null;
	}
	const emoji = typeof value === "string" ? value.trim() : "";
	if (!ALLOWED_EMOJI.has(emoji)) return error(route, 400, "emoji not allowed");
	return { text, emoji };
}

export class CallbackService {
	private readonly options: CallbackOptions;

	constructor(options: CallbackOptions) {
		this.options = options;
	}

	async handle(path: string, raw: Buffer): Promise<HttpResult> {
		const match = /^\/*(reply|react)\/([^/?]+)\/*(?:\?.*)?$/.exec(path);
		const route = match?.[1];
		const token = match?.[2]?.trim();
		if (!route || !token || token.length > 128)
			return error("unknown", 404, "not found");
		if (raw.length > RAW_BODY_LIMIT) return error(route, 413, "body too large");
		const input = fields(route, raw);
		if ("status" in input) return input;
		const { text, emoji } = input;
		const { store, poster, limiter, textLimit, authorizeDm, allowsAgentPost } =
			this.options;
		if (text && [...text].length > textLimit)
			return error(route, 400, "text too long");

		const now = new Date();
		try {
			const ticket = store.peek(token, now);
			let prefix: string | null | undefined;
			if (ticket.dmGrantId != null) {
				prefix = authorizeDm?.(ticket);
				if (!prefix) return error(route, 403, "DM access denied");
			} else {
				if (text && !allowsAgentPost(ticket.channelId))
					return error(route, 403, AGENT_POST_DENIED);
				prefix = agentPrefix(ticket.agentLabel, ticket.username);
			}
			if (text !== null && ticket.postsRemaining <= 0)
				throw new CallbackError("budget");
			if (!limiter.allow(ticket.channelId)) throw new CallbackError("rate");
			if (text === null) {
				await poster.addReaction(ticket.channelId, ticket.messageId, emoji);
				return success(route, ticket);
			}

			const chunks = chunkReply(prefix, text);
			const reserved = store.takePost(token, now);
			await this.post(reserved, chunks, emoji);
			return success(route, reserved);
		} catch (cause) {
			if (cause instanceof DiscordPostError)
				return error(route, 502, "discord post failed");
			if (!(cause instanceof CallbackError)) throw cause;
			switch (cause.code) {
				case "expired":
					return error(route, 410, "callback expired");
				case "budget":
					return error(route, 429, "post budget used");
				case "rate":
					return error(route, 429, "rate limited");
				default:
					return error(route, 404, "callback rejected");
			}
		}
	}

	private async post(
		ticket: CallbackTicket,
		chunks: string[],
		emoji: string | null,
	): Promise<void> {
		const { store, poster } = this.options;
		const { channelId, rootMessageId, hop, owner, producerLinkId, dmGrantId } =
			ticket;
		let posted = false;
		try {
			await poster.postChunks(
				channelId,
				ticket.messageId,
				chunks,
				(messageId) => {
					posted = true;
					store.track({
						messageId,
						channelId,
						rootMessageId,
						hop,
						owner,
						isAgent: true,
						producerLinkId,
						dmGrantId,
					});
				},
			);
		} catch (cause) {
			if (
				!posted &&
				cause instanceof DiscordPostError &&
				!(cause instanceof DiscordPostUnconfirmed)
			) {
				store.refundPost(ticket.tokenHash);
			}
			throw cause;
		}
		if (emoji) {
			try {
				await poster.addReaction(channelId, ticket.messageId, emoji);
			} catch (cause) {
				if (!(cause instanceof DiscordPostError)) throw cause;
				console.warn("callback reaction failed user=" + ticket.userId);
			}
		}
	}
}
