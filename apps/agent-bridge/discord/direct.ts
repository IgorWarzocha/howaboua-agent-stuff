import { bearerHash } from "./grants.ts";
import { sendMessage } from "./discord-sink.ts";
import { setTimeout as delay } from "node:timers/promises";
import { ChannelType, type Client, type Message } from "discord.js";
import type { CallbackStore } from "./callbacks.ts";
import type { ConnectorCatalog } from "./connectors/catalog.ts";
import { messageRecord, replyReference } from "./discord-context.ts";
import type { DMAccess } from "./dm-access.ts";
import { RateLimiter } from "./rate-limit.ts";
import type { Registry } from "./registry.ts";
import { agentName, agentPrefix, roomTextFits } from "./replies.ts";
import { isRecord, isSnowflake, parseUniqueJson } from "./wire.ts";
import {
	payloadHash,
	isRequestId,
	Reservation,
	type RoomPostStore,
	type RoomReceipt,
} from "./room-posts.ts";
import {
	deliverMention,
	type MentionOutcome,
	type OpenCallbacks,
	type Wake,
} from "./routing.ts";
import type { Settings } from "./settings.ts";
import type { CallbackTicket, HttpResult, Link } from "./types.ts";

function response(status: number, body: HttpResult["body"]): HttpResult {
	return { status, body, route: "direct", userId: "", channelId: "" };
}

function receipt(state: Reservation | RoomReceipt): HttpResult {
	if (typeof state === "object") return response(200, { id: state.id });
	return response(409, {
		error:
			state === Reservation.MISMATCH
				? "request_id previously used with different content or permission"
				: "DM outcome unresolved; do not send under a different request_id",
	});
}

function dmPrefix(link: Link, name: string): string {
	const marker = agentPrefix(link.label || link.connectorType, name);
	// End the trusted header before any agent-supplied text.
	return marker + (link.label ? "· " : "(default) · ");
}

export class DirectMessages {
	readonly #client: Client;
	readonly #registry: Registry;
	readonly #connectors: ConnectorCatalog;
	readonly #tokens: Settings["dmGrants"];
	readonly #access: DMAccess;
	readonly #callbacks: CallbackStore;
	readonly #posts: RoomPostStore;
	readonly #limit: RateLimiter;
	readonly #listing = new RateLimiter(30, 60_000);

	constructor(
		client: Client,
		registry: Registry,
		connectors: ConnectorCatalog,
		settings: Settings,
		access: DMAccess,
		callbacks: CallbackStore,
		posts: RoomPostStore,
	) {
		this.#client = client;
		this.#registry = registry;
		this.#connectors = connectors;
		this.#tokens = settings.dmGrants;
		this.#access = access;
		this.#callbacks = callbacks;
		this.#posts = posts;
		this.#limit = new RateLimiter(
			settings.rateLimitMax,
			settings.rateLimitWindowSeconds * 1000,
		);
	}

	#active(linkId: string): Link | null {
		const link = this.#registry.findLink(linkId);
		if (!link || !this.#connectors.has(link.connectorType)) return null;
		if (link.connectorType === "dot") {
			if (
				link.config.pairing_id !== link.id ||
				link.config.discord_user_id !== link.discordUserId
			)
				return null;
		} else if (![...this.#tokens.values()].includes(link.id)) return null;
		return link;
	}

	#permitted(linkId: string, recipient: string, grant: string): boolean {
		const link = this.#active(linkId);
		return !!link && this.#access.grant(link, recipient) === grant;
	}

	readonly authorizeCallback = (ticket: CallbackTicket): string | null => {
		const link = ticket.producerLinkId && this.#active(ticket.producerLinkId);
		if (
			!link ||
			!ticket.dmGrantId ||
			this.#access.grant(link, ticket.userId) !== ticket.dmGrantId
		)
			return null;
		return dmPrefix(link, ticket.username);
	};

	nativeReply(message: Message): Wake | null {
		// Never parse a DM tag. Only a native reply to our own tracked send can wake its producer.
		if (
			message.channel.type !== ChannelType.DM ||
			message.author.bot ||
			message.webhookId != null ||
			!message.content.trim()
		)
			return null;
		const reference = replyReference(message);
		if (!reference) return null;
		const parent = this.#callbacks.tracked(reference, message.channelId);
		if (
			!parent?.isAgent ||
			!parent.owner ||
			!parent.dmGrantId ||
			parent.producerLinkId !== parent.owner.linkId ||
			!this.#permitted(parent.owner.linkId, message.author.id, parent.dmGrantId)
		)
			return null;
		const { owner, rootMessageId, dmGrantId } = parent;
		const hop = parent.hop + 1;
		if (
			!this.#callbacks.track({
				messageId: message.id,
				channelId: message.channelId,
				rootMessageId,
				hop,
				owner,
				dmGrantId,
			})
		)
			return null;
		return {
			producer: owner,
			owner,
			rootId: rootMessageId,
			hop,
			coalesce: false,
		};
	}

	async deliverReply(
		message: Message,
		wake: Wake,
		botId: string,
		callbacks: OpenCallbacks | null,
	): Promise<MentionOutcome> {
		const { channelId } = message;
		const grant = this.#callbacks.tracked(message.id, channelId)?.dmGrantId;
		if (
			!callbacks ||
			!grant ||
			!this.#permitted(wake.producer.linkId, message.author.id, grant)
		) {
			return { summary: "DM permission no longer active.", handoff: "none" };
		}
		return deliverMention(
			{
				botId,
				channelName: "DM",
				channelId,
				trigger: messageRecord(message),
				burst: [],
				tail: [],
				parent: null,
				conversation: [],
				dmGrantId: grant,
			},
			wake,
			this.#registry,
			this.#connectors,
			callbacks,
		);
	}

	readonly operator = async (
		path: string,
		raw: Buffer,
		authorization: string,
	): Promise<HttpResult> => {
		const linkId = this.#tokens.get(bearerHash(authorization) ?? "");
		if (!linkId) return response(401, { error: "dedicated DM grant required" });
		let data: unknown;
		try {
			data = parseUniqueJson(raw);
		} catch {
			return response(400, { error: "invalid JSON" });
		}
		if (!isRecord(data)) return response(400, { error: "expected an object" });
		return this.#request(path, linkId, data, false);
	};

	readonly paired = (
		path: string,
		pairingId: string,
		data: Record<string, unknown>,
	): Promise<HttpResult> => this.#request(path, pairingId, data, true);

	async #request(
		path: string,
		linkId: string,
		data: Record<string, unknown>,
		dot: boolean,
	): Promise<HttpResult> {
		const link = this.#active(linkId);
		if (!link || (link.connectorType === "dot") !== dot)
			return response(403, { error: "inactive link" });
		const keys = Object.keys(data);
		const timeout = new AbortController();
		let operation: Promise<HttpResult>;
		if (path === "/recipients" && keys.length === 0) {
			if (!this.#listing.allow(link.discordUserId))
				return response(429, { error: "rate limited" });
			operation = this.#recipients(link, timeout.signal);
		} else if (
			path === "/dm" &&
			keys.length === 3 &&
			keys.every((k) => ["recipient_id", "text", "request_id"].includes(k))
		) {
			const { recipient_id: recipient, text, request_id: request } = data;
			if (
				!isSnowflake(recipient) ||
				typeof text !== "string" ||
				!roomTextFits(text, "") ||
				!isRequestId(request)
			) {
				return response(400, { error: "invalid DM fields" });
			}
			operation = this.#send(link, recipient, text, request, timeout.signal);
		} else {
			return response(400, { error: "unexpected fields" });
		}

		const unconfirmed = response(502, {
			error: "DM operation unconfirmed; keep the same request_id",
		});
		try {
			return await Promise.race([
				operation,
				delay(25_000, unconfirmed, { signal: timeout.signal }),
			]);
		} catch {
			return unconfirmed;
		} finally {
			timeout.abort();
		}
	}

	async #recipients(link: Link, signal: AbortSignal): Promise<HttpResult> {
		const owner = await this.#client.users.fetch(link.discordUserId);
		signal.throwIfAborted();
		if (!this.#active(link.id))
			return response(403, { error: "inactive link" });
		const recipients = [
			{ id: link.discordUserId, username: owner.username },
			...this.#access.recipients(link),
		];
		return response(200, { recipients });
	}

	async #send(
		link: Link,
		recipient: string,
		text: string,
		requestId: string,
		signal: AbortSignal,
	): Promise<HttpResult> {
		const grant = this.#access.grant(link, recipient);
		if (!grant) return response(403, { error: "DM access denied" });

		// One request ID per link, even if a retry supplies a different recipient.
		const key = { tokenHash: "dm:" + link.id, room: "dm", requestId };
		const digest = payloadHash([recipient, grant, text]);
		const previous = this.#posts.lookup(key, digest);
		if (previous !== null && previous !== Reservation.RETRYABLE)
			return receipt(previous);
		if (
			!this.#limit.allow("from:" + link.discordUserId) ||
			!this.#limit.allow("to:" + recipient)
		) {
			return response(429, { error: "rate limited" });
		}

		const owner = await this.#client.users.fetch(link.discordUserId);
		signal.throwIfAborted();
		const name = agentName(owner.username) || link.discordUserId;
		const prefix = dmPrefix(link, name);
		if (!roomTextFits(text, prefix))
			return response(400, {
				error: "text must fit one message including attribution",
			});
		const target = await this.#client.users.fetch(recipient);
		signal.throwIfAborted();
		if (target.bot) return response(403, { error: "human recipients only" });
		const channel = await target.createDM();
		signal.throwIfAborted();
		if (!this.#permitted(link.id, recipient, grant))
			return response(403, { error: "DM access denied" });
		const claim = this.#posts.reserve(key, digest);
		if (claim !== Reservation.RESERVED) return receipt(claim);
		// After send starts, failure is ambiguous. Never release this reservation.
		const id = await sendMessage(
			this.#client,
			channel.id,
			prefix + text,
			signal,
		);
		signal.throwIfAborted();
		this.#callbacks.track({
			messageId: id,
			channelId: channel.id,
			rootMessageId: id,
			hop: 0,
			isAgent: true,
			owner: { linkId: link.id, username: name },
			producerLinkId: link.id,
			dmGrantId: grant,
		});
		this.#posts.complete(key, { id, url: "" });
		return response(200, { id });
	}
}
