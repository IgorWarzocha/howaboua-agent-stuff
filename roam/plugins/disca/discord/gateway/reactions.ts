import {
	type Client,
	type Component,
	Events,
	type MessageReaction,
	type PartialMessageReaction,
	type PartialUser,
	TextDisplayComponent,
	type User,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import type { DiscordReaction } from "../inbox/reactions.ts";
import { discordPolicyChannelId, discordSurfaceAllowed } from "../policy.ts";
import { sanitizeDiscordLabel } from "../sanitize.ts";
import { discordSibling } from "../sibling.ts";
import type { FindManagedThreadParent } from "../threads/managed-threads.ts";
import { toObservedMessage } from "./context.ts";

const EXCERPT = 100;
const REMEMBERED_MESSAGES = 100;

type Options = {
	config: DiscaConfig;
	botId: string;
	managedThreadParent?: FindManagedThreadParent | undefined;
	open(): boolean;
	/** Keeps a reaction in order with its message's deletion. */
	inOrder(channelId: string, work: () => Promise<void>): void;
	add(reaction: DiscordReaction): Promise<unknown>;
	remove(messageId: string, emoji?: string, userId?: string): Promise<unknown>;
};

/** Keep what people react with. Nothing here counts as activity, so it neither wakes the agent nor ends a nap. */
export function listenForReactions(client: Client, options: Options): void {
	const { config, botId } = options;
	const described = new Map<
		string,
		Pick<DiscordReaction, "author" | "excerpt">
	>();

	/** Fetched once, so a popular message doesn't cost a request per reaction. */
	async function describe({
		message,
	}: MessageReaction | PartialMessageReaction) {
		const known = described.get(message.id);
		if (known) return known;
		const full = message.partial
			? await message.fetch().catch(() => undefined)
			: message;
		if (!full) return;
		const observed = toObservedMessage(full, config, botId);
		const mine =
			full.author.id === botId &&
			!discordSibling(
				full,
				botId,
				config.externalAgentBotId,
				config.connector?.room,
			);
		const inCard = full.content
			? undefined
			: (cardText(full.components) ?? full.poll?.question.text);
		const excerpt = inCard
			? sanitizeDiscordLabel(inCard)
			: [
					observed.body,
					...(observed.files ?? []).map((file) => file.name),
				].join(" ");
		const description = {
			author: mine ? null : observed.senderName,
			excerpt: [...excerpt].slice(0, EXCERPT).join(""),
		};
		described.set(full.id, description);
		const oldest = described.keys().next().value;
		if (described.size > REMEMBERED_MESSAGES && oldest)
			described.delete(oldest);
		return description;
	}

	function heard(
		{ message }: MessageReaction | PartialMessageReaction,
		userId: string,
	) {
		if (!options.open() || userId === botId) return false;
		const policyId = discordPolicyChannelId(
			config,
			message.channel,
			options.managedThreadParent,
		);
		return (
			policyId !== undefined &&
			discordSurfaceAllowed(config, policyId, !message.guildId, userId)
		);
	}

	client.on(Events.MessageReactionAdd, (reaction, user) => {
		if (!heard(reaction, user.id)) return;
		const { message } = reaction;
		options.inOrder(message.channelId, async () => {
			const person = await fullUser(user);
			if (!person || person.bot) return;
			const description = await describe(reaction);
			if (!description || !options.open()) return;
			await options.add({
				...description,
				channelId: message.channelId,
				messageId: message.id,
				emoji: emojiText(reaction),
				userId: person.id,
				userName:
					sanitizeDiscordLabel(
						message.guild?.members.cache.get(person.id)?.displayName ||
							person.displayName,
					) || "Unknown user",
			});
		});
	});
	client.on(Events.MessageReactionRemove, (reaction, user) => {
		const { message } = reaction;
		options.inOrder(message.channelId, async () => {
			await options.remove(message.id, emojiText(reaction), user.id);
		});
	});
	client.on(Events.MessageReactionRemoveEmoji, (reaction) => {
		const { message } = reaction;
		options.inOrder(message.channelId, async () => {
			await options.remove(message.id, emojiText(reaction));
		});
	});
	client.on(Events.MessageReactionRemoveAll, (message) => {
		options.inOrder(message.channelId, async () => {
			await options.remove(message.id);
		});
	});
}

/** The first text in a card. Cards leave the message's own text empty. */
function cardText(components: readonly Component[]): string | undefined {
	for (const component of components) {
		if (component instanceof TextDisplayComponent) return component.content;
		const inside =
			"components" in component
				? cardText(component.components as readonly Component[])
				: undefined;
		if (inside) return inside;
	}
	return undefined;
}

async function fullUser(user: User | PartialUser): Promise<User | undefined> {
	return user.partial ? await user.fetch().catch(() => undefined) : user;
}

function emojiText({
	emoji,
}: MessageReaction | PartialMessageReaction): string {
	const name = sanitizeDiscordLabel(emoji.name ?? "") || "unknown";
	return emoji.id ? `:${name}:` : name;
}
