import { request } from "node:http";
import {
	DiscordPostError,
	DiscordPostUnconfirmed,
	type ReplyPoster,
} from "./replies.ts";
import { isRecord, isSnowflake, readJsonResponse } from "./wire.ts";
import type { RoomReceipt } from "./room-posts.ts";
import { RoomAccessError, type RoomSink } from "./rooms.ts";
import type { DurableBridge } from "./settings.ts";

class DurableOffline extends Error {}

type Operation =
	| { route: "read_room"; limit: number; after?: string }
	| { route: "post"; content: string; reply_to?: string }
	| { route: "react"; message_id: string; emoji: string };

function decode(status: number, reply: unknown) {
	if (!isRecord(reply)) throw new Error("invalid response");
	if (Object.keys(reply).length === 1) {
		if (status === 503 && reply.code === "durable_offline")
			throw new DurableOffline();
		if (
			[400, 401, 403, 404, 413, 502].includes(status) &&
			reply.code === "not_sent"
		) {
			throw new RoomAccessError(status, "Durable bridge refused request", true);
		}
	}
	if (status !== 200) throw new Error("unexpected status");
	return reply;
}

function exchange(
	config: DurableBridge,
	operation: Operation,
): Promise<Record<string, unknown>> {
	const { route, ...fields } = operation;
	const body = Buffer.from(JSON.stringify({ room: config.room, ...fields }));
	return new Promise((resolve, reject) => {
		const req = request({
			host: "127.0.0.1",
			port: config.port,
			agent: false,
			method: "POST",
			path: "/connector/" + route,
			headers: {
				Authorization: "Bearer " + config.token,
				"Content-Type": "application/json",
				"Content-Length": body.length,
				Connection: "close",
			},
		});
		// Do not queue any request bytes until connect succeeds. Only a pre-dispatch
		// timeout/refusal or the exact offline response may select the local client.
		let dispatched = false;
		const connectTimer = setTimeout(
			() => req.destroy(new DurableOffline()),
			250,
		);
		req.once("socket", (socket) =>
			socket.once("connect", () => {
				if (req.destroyed) return;
				clearTimeout(connectTimer);
				dispatched = true;
				req.setTimeout(25_000, () => req.destroy(new Error("timeout")));
				req.end(body);
			}),
		);
		req.once("error", (error: NodeJS.ErrnoException) => {
			clearTimeout(connectTimer);
			if (
				!dispatched &&
				(error.code === "ECONNREFUSED" || error.code === "ETIMEDOUT")
			)
				reject(new DurableOffline());
			else reject(error);
		});
		req.once("response", (response) => {
			resolve(
				readJsonResponse(response, 2_000_000).then((body) =>
					decode(response.statusCode ?? 0, body),
				),
			);
		});
	});
}

// Select the transport once. A post can fall back only on a confirmed offline
// result; a bad reply or a lost connection may mean Discord already received it.
export function withDurable(
	config: DurableBridge | null,
	rooms: RoomSink,
	replies: ReplyPoster,
): { roomSink: RoomSink; poster: ReplyPoster } {
	if (!config) return { roomSink: rooms, poster: replies };
	const gateway = config;
	async function call(room: string, operation: Operation) {
		if (room !== gateway.room) throw new DurableOffline();
		try {
			return await exchange(gateway, operation);
		} catch (error) {
			if (error instanceof DurableOffline || error instanceof RoomAccessError)
				throw error;
			throw new RoomAccessError(
				502,
				"Durable bridge did not confirm the operation",
			);
		}
	}

	async function post(
		room: string,
		content: string,
		replyTo: string | null,
	): Promise<RoomReceipt> {
		const { id, url } = await call(room, {
			route: "post",
			content,
			reply_to: replyTo ?? undefined,
		});
		if (!isSnowflake(id) || typeof url !== "string")
			throw new RoomAccessError(502, "Durable bridge returned no receipt");
		return { id, url };
	}

	async function react(room: string, messageId: string, emoji: string) {
		const reply = await call(room, {
			route: "react",
			message_id: messageId,
			emoji,
		});
		if (reply.ok !== true)
			throw new RoomAccessError(502, "Durable did not confirm reaction");
	}

	const roomSink: RoomSink = {
		ownerPrefix: (owner, label) => rooms.ownerPrefix(owner, label),
		async readRoom(room, limit, after) {
			return fallback(readHistory(room, limit, after), () =>
				rooms.readRoom(room, limit, after),
			);
		},
		react: (room, id, emoji) =>
			fallback(react(room, id, emoji), () => rooms.react(room, id, emoji)),
		postToRoom: (room, content, replyTo) =>
			fallback(post(room, content, replyTo), () =>
				rooms.postToRoom(room, content, replyTo),
			),
	};

	async function readHistory(
		room: string,
		limit: number,
		after: string | null,
	) {
		const { messages } = await call(room, {
			route: "read_room",
			limit,
			after: after ?? undefined,
		});
		if (
			!Array.isArray(messages) ||
			messages.length > limit ||
			!messages.every(isRecord) ||
			!messages.every(
				(m) =>
					isSnowflake(m.id) &&
					isSnowflake(m.author_id) &&
					typeof m.text === "string" &&
					typeof m.author === "string",
			)
		) {
			throw new RoomAccessError(
				502,
				"Durable bridge returned invalid room history",
			);
		}
		return messages;
	}

	const poster: ReplyPoster = {
		async postChunks(channelId, messageId, chunks, onPost) {
			for (const [index, chunk] of chunks.entries()) {
				let receipt: RoomReceipt;
				try {
					receipt = await post(channelId, chunk, messageId);
				} catch (error) {
					if (error instanceof DurableOffline) {
						// Never replay already confirmed chunks.
						return replies.postChunks(
							channelId,
							messageId,
							chunks.slice(index),
							onPost,
						);
					}
					if (error instanceof RoomAccessError && error.beforeSend)
						throw new DiscordPostError("Durable refused callback");
					throw new DiscordPostUnconfirmed("Durable did not confirm callback");
				}
				onPost(receipt.id);
			}
		},
		async addReaction(channelId, messageId, emoji) {
			try {
				await react(channelId, messageId, emoji);
			} catch (error) {
				if (error instanceof DurableOffline)
					return replies.addReaction(channelId, messageId, emoji);
				throw new DiscordPostError("Durable did not confirm reaction");
			}
		},
	};
	return { roomSink, poster };
}

function fallback<T>(primary: Promise<T>, local: () => Promise<T>): Promise<T> {
	return primary.catch((error) => {
		if (error instanceof DurableOffline) return local();
		throw error;
	});
}
