import { isRecord, isSnowflake, parseUniqueJson } from "./wire.ts";
import { createHash } from "node:crypto";
import { AGENT_LABEL } from "./replies.ts";

export interface RoomGrant {
	tokenHash: string;
	rooms: ReadonlySet<string>;
	post: boolean;
	ownerId: string | null;
	label: string;
}

const TOKEN = /^[A-Za-z0-9._~+/-]{1,256}={0,2}$/;

function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

export function bearerHash(authorization: string): string | null {
	const token = authorization.slice(7);
	return authorization.slice(0, 7).toLowerCase() === "bearer " &&
		TOKEN.test(token)
		? digest(token)
		: null;
}

export function parseRoomGrants(raw: string): RoomGrant[] {
	if (!raw.trim()) return [];
	const data = parseUniqueJson(raw);
	if (!Array.isArray(data)) throw new Error("expected a JSON array");
	const grants = new Map<string, RoomGrant>();
	for (const item of data) {
		if (
			!isRecord(item) ||
			!("token" in item && "rooms" in item && "post" in item) ||
			Object.keys(item).some(
				(k) => !["token", "rooms", "post", "owner_id", "label"].includes(k),
			)
		) {
			throw new Error("invalid grant fields");
		}
		const { token, rooms, post, owner_id: ownerId, label = "Agent" } = item;
		if (typeof token !== "string" || !TOKEN.test(token))
			throw new Error("invalid bearer token");
		if (!Array.isArray(rooms) || !rooms.length || !rooms.every(isSnowflake)) {
			throw new Error("expected non-empty room ID strings");
		}
		if (typeof post !== "boolean") throw new Error("post must be a boolean");
		if (ownerId !== undefined && !isSnowflake(ownerId)) {
			throw new Error("owner_id must be a Discord user ID string");
		}
		if (
			typeof label !== "string" ||
			!AGENT_LABEL.test(label) ||
			("label" in item && !ownerId)
		) {
			throw new Error("label requires an owner_id and a valid agent label");
		}
		const tokenHash = digest(token);
		if (grants.has(tokenHash)) throw new Error("duplicate bearer token");
		grants.set(tokenHash, {
			tokenHash,
			rooms: new Set(rooms),
			post,
			ownerId: ownerId ?? null,
			label,
		});
	}
	return [...grants.values()];
}
