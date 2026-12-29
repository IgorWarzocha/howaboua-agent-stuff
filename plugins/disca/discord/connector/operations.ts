import { randomBytes } from "node:crypto";
import {
	ChannelType,
	DiscordAPIError,
	MessageType,
	type Client,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import { discordSurfaceAllowed } from "../policy.ts";
import { hasExternalAgentMarker } from "../sibling.ts";

export type ConnectorCommand =
	| { kind: "read"; room: string; limit: number; after?: string }
	| { kind: "post"; room: string; content: string; replyTo?: string }
	| { kind: "react"; room: string; messageId: string; emoji: string };

export class ConnectorRejection extends Error {
	readonly status: number;

	constructor(status: number) {
		super("Connector request refused before dispatch");
		this.status = status;
	}
}

const id = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[1-9][0-9]{0,19}$/u.test(v) &&
	BigInt(v) < 2n ** 64n;
const reactions = new Set(["👀", "✅", "❌", "⏳", "👍"]);

export function connectorCommand(
	path: string,
	payload: unknown,
	room: string,
): ConnectorCommand {
	if (!payload || typeof payload !== "object" || Array.isArray(payload))
		throw new ConnectorRejection(400);
	const p = payload as Record<string, unknown>;
	if (p["room"] !== room) throw new ConnectorRejection(403);
	const only = (...fields: string[]) =>
		Object.keys(p).every((key) => key === "room" || fields.includes(key));
	if (path === "/connector/read_room" && only("limit", "after")) {
		const { limit, after } = p;
		if (
			typeof limit === "number" &&
			Number.isInteger(limit) &&
			limit >= 1 &&
			limit <= 100 &&
			(after === undefined || id(after))
		) {
			return {
				kind: "read",
				room,
				limit,
				...(after === undefined ? {} : { after }),
			};
		}
	}
	if (path === "/connector/post" && only("content", "reply_to")) {
		const { content, reply_to: replyTo } = p;
		if (
			typeof content === "string" &&
			content.length <= 2000 &&
			hasExternalAgentMarker(content) &&
			(replyTo === undefined || id(replyTo))
		) {
			return {
				kind: "post",
				room,
				content,
				...(replyTo === undefined ? {} : { replyTo }),
			};
		}
	}
	if (
		path === "/connector/react" &&
		only("message_id", "emoji") &&
		id(p["message_id"]) &&
		typeof p["emoji"] === "string" &&
		reactions.has(p["emoji"])
	) {
		return {
			kind: "react",
			room,
			messageId: p["message_id"],
			emoji: p["emoji"],
		};
	}
	throw new ConnectorRejection(400);
}

async function beforeWrite<T>(read: Promise<T>): Promise<T> {
	try {
		return await read;
	} catch (error) {
		const status =
			error instanceof DiscordAPIError && [403, 404].includes(error.status)
				? error.status
				: 502;
		throw new ConnectorRejection(status);
	}
}

export async function runConnectorCommand(
	client: Client,
	config: DiscaConfig,
	op: ConnectorCommand,
) {
	if (
		op.room !== config.connector?.room ||
		!discordSurfaceAllowed(config, op.room, false)
	)
		throw new ConnectorRejection(403);
	const channel = await beforeWrite(client.channels.fetch(op.room));
	if (channel?.id !== op.room || channel.type !== ChannelType.GuildText)
		throw new ConnectorRejection(403);
	if (op.kind === "read") {
		const page = await channel.messages.fetch({
			limit: op.limit,
			...(op.after ? { after: op.after } : {}),
			cache: false,
		});
		const messages = [...page.values()].sort(
			(a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id),
		);
		return {
			messages: messages.map((m) => ({
				id: m.id,
				author: m.author.username,
				author_id: m.author.id,
				text: m.content,
				reply_to:
					m.type === MessageType.Reply && m.reference?.channelId === op.room
						? (m.reference.messageId ?? null)
						: null,
			})),
		};
	}
	const messages = channel.messages;
	async function replyTarget(targetId: string) {
		// Keep a reply or reaction pinned to a real message in this room.
		const target = await beforeWrite(
			messages.fetch({ message: targetId, force: true, cache: false }),
		);
		if (target.channelId !== op.room || target.id !== targetId)
			throw new ConnectorRejection(404);
		return target;
	}
	if (op.kind === "react") {
		const target = await replyTarget(op.messageId);
		await target.react(op.emoji);
		return { ok: true };
	}
	if (op.replyTo) await replyTarget(op.replyTo);
	// failIfNotExists anchors at Discord itself. Never retry as a standalone message.
	const sent = await channel.send({
		content: op.content,
		allowedMentions: { parse: [], repliedUser: false },
		...(op.replyTo
			? { reply: { messageReference: op.replyTo, failIfNotExists: true } }
			: {}),
		nonce: randomBytes(12).toString("hex"),
		enforceNonce: true,
	});
	return { id: sent.id, url: sent.url };
}
