import { createHmac } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { reply, target } from "./delivery.ts";
import { equal, field, object, snowflake, type Data } from "./protocol.ts";
import type { Connector } from "./inbox.ts";

export function signedWebhook(
	headers: IncomingHttpHeaders,
	raw: Buffer,
	secret: string,
) {
	const stamp = headers["x-webhook-timestamp"],
		signature = headers["x-webhook-signature"];
	if (
		typeof stamp !== "string" ||
		!/^\d{10}$/.test(stamp) ||
		Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
		typeof signature !== "string"
	)
		return false;
	const digest = createHmac("sha256", secret)
		.update(stamp + ".")
		.update(raw)
		.digest("hex");
	return equal(signature, "sha256=" + digest);
}

interface DiscordConfig {
	owner: string;
	channel: string;
	host: string;
	prefix: string;
	label?: string;
}

function channelHistory(rows: unknown[], requests: unknown[], owner: string) {
	const active = new Set(requests.map((request) => object(request).message_id));
	const firstLink = field(object(requests[0]), "message_link");
	const channel = firstLink.slice(0, firstLink.lastIndexOf("/") + 1);
	const conversation = [];
	for (const row of rows) {
		const {
			message_id,
			user_id,
			text,
			author_is_bot,
			reply_to_message_id,
			message_link,
		} = object(row);
		if (
			!snowflake(message_id) ||
			active.has(message_id) ||
			!snowflake(user_id) ||
			typeof text !== "string" ||
			typeof author_is_bot !== "boolean" ||
			message_link !== channel + message_id
		)
			continue;
		const author = author_is_bot
			? "bot"
			: user_id === owner
				? "owner"
				: "other participant";
		conversation.push({
			message_id,
			user_id,
			author,
			text,
			reply_to_message_id: snowflake(reply_to_message_id)
				? reply_to_message_id
				: null,
		});
	}
	return conversation;
}

function mention(data: Data, config: DiscordConfig) {
	const paired = config.label !== undefined;
	if (
		paired
			? data.label !== config.label
			: data.label !== "dot" && data.label !== "default"
	)
		return null;
	if (!Array.isArray(data.requests) || !data.requests.length)
		throw new TypeError("Missing requests");
	const dm = data.channel === "DM";
	if (dm && (!paired || data.requests.length !== 1)) return null;
	const texts: string[] = [];
	for (const request of data.requests) {
		const item = object(request);
		const id = field(item, "message_id"),
			user = field(item, "user_id");
		const link =
			/^https:\/\/discord\.com\/channels\/(@me|\d+)\/(\d{1,20})\/(\d+)$/.exec(
				field(item, "message_link"),
			);
		if (
			!link ||
			link[3] !== id ||
			(dm
				? link[1] !== "@me"
				: link[1] === "@me" || link[2] !== config.channel) ||
			item.author_is_bot !== false ||
			!snowflake(user) ||
			(!paired && user !== config.owner)
		)
			return null;
		const text = field(item, "text");
		const author = user === config.owner ? "owner" : "other participant";
		texts.push(paired ? JSON.stringify({ author, user_id: user, text }) : text);
	}
	const first = object(data.requests[0]);
	if (paired && !dm && Array.isArray(data.conversation)) {
		const conversation = channelHistory(
			data.conversation,
			data.requests,
			config.owner,
		);
		if (conversation.length) texts.push(JSON.stringify({ conversation }));
	}
	const stamp = field(first, "timestamp");
	if (!/(Z|[+-]\d\d:?\d\d)$/.test(stamp) || !Number.isFinite(Date.parse(stamp)))
		throw new TypeError("Invalid timestamp");
	const url = field(object(data.callback), "reply_url");
	const path = target(url, config.host);
	const prefix = config.prefix + "/reply/";
	if (
		!path.startsWith(prefix) ||
		!/^[A-Za-z0-9_-]+$/.test(path.slice(prefix.length))
	)
		throw new TypeError("Invalid reply endpoint");
	return {
		id: field(first, "message_id"),
		text: texts.join("\n"),
		target: url,
		stamp,
	};
}

export function discord(config: DiscordConfig): Connector {
	return {
		event: "discord.mention",
		retention: 86400,
		ingest: (data) => mention(data, config),
		eligible: () => true,
		validText: (text) => Array.from(text).length <= 8000,
		send: (url, text) => reply(url, config.host, text),
	};
}
