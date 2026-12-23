import type { DiscaConfig } from "../config.ts";
import type {
	DiscordContextLine,
	DiscordInboundTurn,
	DiscordMessageHandle,
} from "../contracts.ts";
import { createWakeWordMatcher } from "../gateway/wake-words.ts";
import { matchesDiscordWakePolicy } from "../policy.ts";
import { sanitizeDiscordLabel, sanitizeDiscordText } from "../sanitize.ts";
import { splitAgentMarker } from "../sibling.ts";
import type {
	RoomMessage,
	SharedGateway,
	SharedGatewayRequests,
} from "./requests.ts";

const DISCORD_EPOCH = 1_420_070_400_000;
const KEPT = 300;
const MAX_ANCESTORS = 4;

export const sentAt = (id: string) => Number(BigInt(id) >> 22n) + DISCORD_EPOCH;

/** Turns what the shared gateway reads into the same events the agent's own connection would give. */
export function sharedGatewayIntake(
	config: DiscaConfig,
	gateway: SharedGateway,
	requests: SharedGatewayRequests,
) {
	const patterns = createWakeWordMatcher(config);
	const known = new Map<string, RoomMessage>();

	function remember(message: RoomMessage) {
		known.set(message.id, message);
		const oldest = known.keys().next().value;
		if (known.size > KEPT && oldest !== undefined) known.delete(oldest);
	}
	async function find(id: string) {
		const kept = known.get(id);
		if (kept) return kept;
		// The gateway only reads forward, so ask for the first message after the one before it.
		const [found] = await requests
			.read(1, (BigInt(id) - 1n).toString())
			.catch(() => []);
		if (found?.id !== id) return;
		remember(found);
		return found;
	}
	/** Anybody can type a label. Only the shared bot's own posts are other agents. */
	const speaker = (message: RoomMessage) => {
		const marked = config.allowedUserIds.has(message.authorId)
			? undefined
			: splitAgentMarker(message.text);
		const own = marked?.name === gateway.label;
		const sibling =
			!own && message.authorId === config.externalAgentBotId
				? marked
				: undefined;
		return {
			own,
			sibling,
			text: sanitizeDiscordText(
				(own ? marked : sibling)?.content ?? message.text,
			).trim(),
		};
	};

	return {
		authorOf: async (id: string) => (await find(id))?.authorId,
		remember,
		async turn(message: RoomMessage): Promise<DiscordInboundTurn | undefined> {
			const { own, sibling, text } = speaker(message);
			// The gateway doesn't say who is a bot. Only people somebody listed are heard, so two bots never answer each other for ever.
			if (own || !(sibling || config.allowedUserIds.has(message.authorId)))
				return;
			const lines: DiscordContextLine[] = [];
			const handles: Record<string, DiscordMessageHandle> = {
				[message.id]: { channelId: gateway.room, messageId: message.id },
			};
			let replyToSelf = false;
			for (
				let next = sibling ? null : message.replyTo;
				next && lines.length < MAX_ANCESTORS;
			) {
				const parent = await find(next);
				if (!parent || handles[parent.id]) break;
				const from = speaker(parent);
				if (!lines.length) replyToSelf = from.own;
				handles[parent.id] = { channelId: gateway.room, messageId: parent.id };
				lines.unshift({
					kind: "reply",
					messageId: parent.id,
					senderName:
						from.sibling?.name ??
						(sanitizeDiscordLabel(parent.author) || "Unknown user"),
					body: (from.text.replace(/\s+/gu, " ") || "[No text]").slice(
						0,
						1_000,
					),
				});
				next = parent.replyTo;
			}
			const { aliasPattern, topicPattern } = await patterns();
			const calls = (pattern: RegExp | null) =>
				matchesDiscordWakePolicy({
					isDm: false,
					channelId: gateway.room,
					channelPolicy: config.channelPolicy,
					allowedChannelIds: config.allowedChannelIds,
					excludedChannelIds: config.excludedChannelIds,
					mentioned: false,
					isReplyToBot: pattern === aliasPattern && replyToSelf,
					content: text,
					aliasPattern: pattern,
				});
			const wakeReason = sibling
				? undefined
				: calls(aliasPattern)
					? "addressed"
					: topicPattern && calls(topicPattern)
						? "topic"
						: undefined;
			return {
				id: message.id,
				cause: wakeReason ? "directed" : "ambient",
				...(wakeReason ? { wakeReason } : {}),
				audience: "room",
				actor: sibling
					? "sibling"
					: message.authorId === config.ownerId
						? "owner"
						: "participant",
				...(sibling ? {} : { actorId: message.authorId }),
				channelId: gateway.room,
				channelLabel: "the shared channel",
				senderName:
					sibling?.name ??
					(sanitizeDiscordLabel(message.author) || "Unknown user"),
				sourceMessageId: message.id,
				replyToMessageId: message.id,
				body:
					text ||
					"[A file, sticker or embed. The shared connection only carries text.]",
				receivedAt: new Date(sentAt(message.id)).toISOString(),
				context: lines,
				attachments: [],
				handles,
			};
		},
	};
}
