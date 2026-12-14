import { randomBytes } from "node:crypto";
import {
	type Client,
	DiscordAPIError,
	type Message,
	type MessageMentionOptions,
	Routes,
} from "discord.js";
import {
	DiscordPostError,
	DiscordPostUnconfirmed,
	type ReplyPoster,
} from "./replies.ts";
import { isRecord, isSnowflake } from "./wire.ts";

export function mentionsNone(): MessageMentionOptions {
	return { parse: [], repliedUser: false };
}

export async function reactHandoff(
	message: Message,
	sent: boolean,
): Promise<void> {
	try {
		await message.react(sent ? "📨" : "⚠️");
	} catch {
		console.warn("handoff reaction failed sent=" + sent);
	}
}

// DM sends and callback chunks share nonce, mention and receipt guarantees.
export async function sendMessage(
	client: Client,
	channelId: string,
	content: string,
	signal: AbortSignal,
	replyTo?: string,
): Promise<string> {
	let receipt: unknown;
	try {
		receipt = await client.rest.post(Routes.channelMessages(channelId), {
			signal,
			body: {
				content,
				allowed_mentions: { parse: [], replied_user: false },
				message_reference: replyTo
					? {
							message_id: replyTo,
							channel_id: channelId,
							fail_if_not_exists: true,
						}
					: undefined,
				nonce: randomBytes(12).toString("hex"),
				enforce_nonce: true,
			},
		});
	} catch (cause) {
		if (
			cause instanceof DiscordAPIError &&
			cause.status >= 400 &&
			cause.status < 500
		) {
			throw new DiscordPostError("discord post failed");
		}
		throw new DiscordPostUnconfirmed("discord post not confirmed");
	}
	if (
		!isRecord(receipt) ||
		receipt.channel_id !== channelId ||
		!isSnowflake(receipt.id)
	) {
		throw new DiscordPostUnconfirmed("discord post missing receipt");
	}
	return receipt.id;
}

export class DiscordSink implements ReplyPoster {
	private readonly client: Client;

	constructor(client: Client) {
		this.client = client;
	}

	async postChunks(
		channelId: string,
		messageId: string,
		chunks: readonly string[],
		onPost: (id: string) => void,
	): Promise<void> {
		const signal = AbortSignal.timeout(30_000);
		for (const content of chunks) {
			const id = await sendMessage(
				this.client,
				channelId,
				content,
				signal,
				messageId,
			);
			onPost(id);
		}
	}

	async addReaction(
		channelId: string,
		messageId: string,
		emoji: string,
	): Promise<void> {
		try {
			await this.client.rest.put(
				Routes.channelMessageOwnReaction(
					channelId,
					messageId,
					encodeURIComponent(emoji),
				),
				{
					signal: AbortSignal.timeout(30_000),
				},
			);
		} catch {
			throw new DiscordPostError("discord reaction failed");
		}
	}
}
