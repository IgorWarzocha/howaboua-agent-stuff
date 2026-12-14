import { bearerHash, type RoomGrant } from "./grants.ts";
import {
	AGENT_POST_DENIED,
	ALLOWED_EMOJI,
	EXTERNAL_AGENT_PREFIX,
	RAW_BODY_LIMIT,
	roomTextFits,
} from "./replies.ts";
import { isRecord, isSnowflake, parseUniqueJson } from "./wire.ts";
import {
	payloadHash,
	isRequestId,
	Reservation,
	type RoomPostStore,
	type RoomReceipt,
} from "./room-posts.ts";
import type { HttpResult } from "./types.ts";

export const ROOM_PATHS = new Set(["/read_room", "/post_to_room", "/react"]);
const UNRESOLVED =
	"post outcome unresolved; do not use a new request_id for this post";
const TOO_LONG = "text must fit one Discord message with attribution";
type Payload = Record<string, unknown>;

export class RoomAccessError extends Error {
	readonly status: number;
	readonly beforeSend: boolean;

	constructor(status: number, message: string, beforeSend = false) {
		super(message);
		this.status = status;
		this.beforeSend = beforeSend;
	}
}

export interface RoomSink {
	readRoom(
		room: string,
		limit: number,
		after: string | null,
	): Promise<Payload[]>;
	react(room: string, messageId: string, emoji: string): Promise<void>;
	ownerPrefix(ownerId: string, label: string): Promise<string>;
	postToRoom(
		room: string,
		content: string,
		replyTo: string | null,
	): Promise<RoomReceipt>;
}

function failure(route: string, status: number, error: string): HttpResult {
	return { status, body: { error }, route, userId: "", channelId: "" };
}

function success(route: string, room: string, body: Payload): HttpResult {
	return { status: 200, body, route, userId: "", channelId: room };
}

function payload(raw: Buffer): Payload {
	let value: unknown;
	try {
		value = parseUniqueJson(raw);
	} catch {
		throw new RoomAccessError(400, "invalid JSON object");
	}
	if (!isRecord(value)) throw new RoomAccessError(400, "invalid JSON object");
	return value;
}

function onlyFields(data: Payload, fields: string[]) {
	if (Object.keys(data).some((key) => !fields.includes(key)))
		throw new RoomAccessError(400, "unexpected fields");
}

function id(data: Payload, field: string): string {
	const value = data[field];
	if (!isSnowflake(value))
		throw new RoomAccessError(400, field + " must be a Discord ID string");
	return value;
}

function previousResult(
	room: string,
	state: Reservation | RoomReceipt | null,
): HttpResult | null {
	if (state === Reservation.MISMATCH)
		return failure(
			"post_to_room",
			409,
			"request_id already used with different payload",
		);
	if (state === Reservation.UNRESOLVED)
		return failure("post_to_room", 409, UNRESOLVED);
	if (state && typeof state === "object")
		return success("post_to_room", room, { id: state.id, url: state.url });
	return null;
}

export class RoomService {
	readonly #grants: Map<string, RoomGrant>;
	readonly #sink: RoomSink;
	readonly #posts: RoomPostStore;
	readonly #allowsAgentPost: (room: string) => boolean;

	constructor(
		grants: readonly RoomGrant[],
		sink: RoomSink,
		posts: RoomPostStore,
		allowsAgentPost: (room: string) => boolean,
	) {
		this.#grants = new Map(grants.map((grant) => [grant.tokenHash, grant]));
		this.#sink = sink;
		this.#posts = posts;
		this.#allowsAgentPost = allowsAgentPost;
	}

	async handle(
		path: string,
		raw: Buffer,
		authorization: string,
	): Promise<HttpResult> {
		if (!ROOM_PATHS.has(path) || !this.#grants.size)
			return failure("unknown", 404, "not found");
		const route = path.slice(1);
		const grant = this.#grants.get(bearerHash(authorization) ?? "");
		if (!grant) return failure(route, 401, "bearer authorization required");
		if (raw.length > RAW_BODY_LIMIT)
			return failure(route, 413, "body too large");
		try {
			const data = payload(raw);
			const room = id(data, "room");
			if (!grant.rooms.has(room) || (route !== "read_room" && !grant.post)) {
				return failure(route, 403, "room access denied");
			}
			if (route === "read_room") {
				onlyFields(data, ["room", "limit", "after"]);
				const { limit = 20 } = data;
				if (
					typeof limit !== "number" ||
					!Number.isInteger(limit) ||
					limit < 1 ||
					limit > 100
				) {
					return failure(route, 400, "limit must be an integer from 1 to 100");
				}
				const after = "after" in data ? id(data, "after") : null;
				return success(route, room, {
					messages: await this.#sink.readRoom(room, limit, after),
				});
			}
			if (route === "react") {
				onlyFields(data, ["room", "message_id", "emoji"]);
				const messageId = id(data, "message_id");
				const { emoji } = data;
				if (typeof emoji !== "string" || !ALLOWED_EMOJI.has(emoji))
					return failure(route, 400, "emoji not allowed");
				await this.#sink.react(room, messageId, emoji);
				return success(route, room, { ok: true });
			}
			if (!this.#allowsAgentPost(room))
				return failure(route, 403, AGENT_POST_DENIED);
			return await this.#post(grant, room, data);
		} catch (error) {
			if (error instanceof RoomAccessError)
				return failure(route, error.status, error.message);
			throw error;
		}
	}

	async #post(
		grant: RoomGrant,
		room: string,
		data: Payload,
	): Promise<HttpResult> {
		const route = "post_to_room";
		onlyFields(data, ["room", "text", "request_id", "reply_to"]);
		const replyTo = "reply_to" in data ? id(data, "reply_to") : null;
		const { request_id: requestId, text } = data;
		if (!isRequestId(requestId)) {
			return failure(route, 400, "invalid request_id");
		}
		if (typeof text !== "string" || !roomTextFits(text, ""))
			return failure(route, 400, TOO_LONG);

		const key = { tokenHash: grant.tokenHash, room, requestId };
		const hash = payloadHash([text, replyTo]);
		let prefix = EXTERNAL_AGENT_PREFIX;
		try {
			const previous = previousResult(room, this.#posts.lookup(key, hash));
			if (previous) return previous;
			if (grant.ownerId)
				prefix = await this.#sink.ownerPrefix(grant.ownerId, grant.label);
			if (!roomTextFits(text, prefix)) return failure(route, 400, TOO_LONG);
			const existing = previousResult(room, this.#posts.reserve(key, hash));
			if (existing) return existing;
		} catch (error) {
			if (error instanceof RoomAccessError) throw error;
			console.error("room post reservation unavailable");
			return failure(
				route,
				503,
				"post ledger unavailable; retry only with the same request_id",
			);
		}

		// Release a claim only when the transport guarantees no send was attempted.
		let receipt: RoomReceipt;
		try {
			receipt = await this.#sink.postToRoom(room, prefix + text, replyTo);
		} catch (error) {
			if (!(error instanceof RoomAccessError && error.beforeSend))
				return failure(route, 409, UNRESOLVED);
			try {
				this.#posts.allowRetry(key);
			} catch {
				console.error("room post retry could not be recorded");
				return failure(route, 409, UNRESOLVED);
			}
			throw error;
		}
		try {
			this.#posts.complete(key, receipt);
		} catch {
			console.error("room post receipt could not be recorded");
			return failure(route, 409, UNRESOLVED);
		}
		return success(route, room, { id: receipt.id, url: receipt.url });
	}
}
