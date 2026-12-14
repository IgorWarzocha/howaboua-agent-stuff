import { randomBytes } from "node:crypto";
import { ChannelType, DiscordAPIError, type Client } from "discord.js";
import { replyReference } from "./discord-context.ts";
import { mentionsNone } from "./discord-sink.ts";
import { agentPrefix } from "./replies.ts";
import { RoomAccessError, type RoomSink } from "./rooms.ts";

async function checked<T>(
	work: Promise<T>,
	missing: string,
	forbidden: string,
): Promise<T> {
	try {
		return await work;
	} catch (error) {
		if (error instanceof DiscordAPIError) {
			if (error.status === 404) throw new RoomAccessError(404, missing, true);
			if (error.status === 403) throw new RoomAccessError(403, forbidden, true);
		}
		throw error;
	}
}

async function operation<T>(
	work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const deadline = new AbortController();
	const timer = setTimeout(() => deadline.abort(), 30_000);
	try {
		return await Promise.race([
			work(deadline.signal),
			new Promise<never>((_, reject) =>
				deadline.signal.addEventListener("abort", () =>
					reject(deadline.signal.reason),
				),
			),
		]);
	} catch (error) {
		if (error instanceof RoomAccessError) throw error;
		console.warn("discord room operation failed");
		throw new RoomAccessError(502, "Discord room operation failed");
	} finally {
		clearTimeout(timer);
	}
}

export class DiscordRooms implements RoomSink {
	readonly #client: Client;

	constructor(client: Client) {
		this.#client = client;
	}

	async #channel(room: string) {
		const channel = await checked(
			this.#client.channels.fetch(room, { force: true }),
			"room not found",
			"room is not accessible",
		);
		if (
			!channel ||
			channel.id !== room ||
			!(
				channel.type === ChannelType.GuildText ||
				channel.type === ChannelType.GuildAnnouncement ||
				channel.isThread()
			)
		) {
			throw new RoomAccessError(
				403,
				"room must be a guild text channel or thread",
				true,
			);
		}
		return channel;
	}

	ownerPrefix(ownerId: string, label: string) {
		return operation(async () => {
			const missing = "configured Discord owner not found";
			const owner = await checked(
				this.#client.users.fetch(ownerId),
				missing,
				"configured Discord owner is not accessible",
			);
			if (owner.id !== ownerId) throw new RoomAccessError(404, missing, true);
			return agentPrefix(label, owner.displayName, owner.username);
		});
	}

	readRoom(room: string, limit: number, after: string | null) {
		return operation(async (signal) => {
			const channel = await this.#channel(room);
			signal.throwIfAborted();
			const rows = await checked(
				channel.messages.fetch({
					limit,
					after: after ?? undefined,
					cache: false,
				}),
				"room not found",
				"room history is not readable",
			);
			// Discord returns newest first, including the oldest unread page selected by after.
			return rows
				.map((message) => ({
					id: message.id,
					author: message.author.username,
					author_id: message.author.id,
					text: message.content,
					reply_to: replyReference(message),
				}))
				.reverse();
		});
	}

	async #target(room: string, id: string, kind: "reaction" | "reply") {
		const channel = await this.#channel(room);
		const missing = kind + " target not found in room";
		const target = await checked(
			channel.messages.fetch({ message: id, force: true, cache: false }),
			missing,
			kind === "reply"
				? "reply target is not readable"
				: "cannot react in room",
		);
		if (target.id !== id || target.channelId !== room)
			throw new RoomAccessError(404, missing, true);
		return { channel, target };
	}

	react(room: string, messageId: string, emoji: string) {
		return operation(async (signal) => {
			const { target } = await this.#target(room, messageId, "reaction");
			signal.throwIfAborted();
			await checked(
				target.react(emoji),
				"reaction target not found in room",
				"cannot react in room",
			);
		});
	}

	postToRoom(room: string, content: string, replyTo: string | null) {
		return operation(async (signal) => {
			const channel = replyTo
				? (await this.#target(room, replyTo, "reply")).channel
				: await this.#channel(room);
			// A timed-out lookup must not start a late send. A timeout during send leaves the claim unresolved.
			signal.throwIfAborted();
			const sent = await channel.send({
				content,
				allowedMentions: mentionsNone(),
				reply: replyTo
					? { messageReference: replyTo, failIfNotExists: true }
					: undefined,
				nonce: randomBytes(12).toString("hex"),
				enforceNonce: true,
			});
			return { id: sent.id, url: sent.url };
		});
	}
}
