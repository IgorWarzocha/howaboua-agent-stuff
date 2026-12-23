import type { Message } from "discord.js";
import { sanitizeDiscordLabel, sanitizeDiscordText } from "./sanitize.ts";

type SiblingSource = Pick<
	Message,
	"author" | "channelId" | "content" | "guild" | "webhookId"
>;

// Check the external marker before sanitizing. Normalization must not create a marker.
const EXTERNAL_MARKER =
	/^\[(external (?:Agent|Clanker)|[A-Za-z0-9][A-Za-z0-9 ._'-]{0,31}(?<! )'s [A-Za-z0-9][A-Za-z0-9_-]{0,31})\](?:[ \t\r\n]+|$)/u;
const SIBLING_MARKER = /^\[sibling:([^\]\n]{1,60})\][ \t]*:?[ \t]*/iu;

export function hasExternalAgentMarker(content: string): boolean {
	return EXTERNAL_MARKER.test(content);
}

/** Another agent's label and what it said, from a post through a shared bot. */
export function splitAgentMarker(
	content: string,
): { name: string; content: string } | undefined {
	const marker = EXTERNAL_MARKER.exec(content);
	return marker?.[1]
		? { name: marker[1], content: content.slice(marker[0].length) }
		: undefined;
}

export function isExternalAgentAuthor(
	message: SiblingSource,
	botId: string | undefined,
	externalAgentBotId: string | undefined,
	connectorRoom?: string,
): boolean {
	return (
		Boolean(message.guild) &&
		!message.webhookId &&
		message.author.bot &&
		(message.author.id === botId
			? message.channelId === connectorRoom && Boolean(connectorRoom)
			: message.author.id === externalAgentBotId)
	);
}

export function discordSibling(
	message: SiblingSource,
	botId: string | undefined,
	externalAgentBotId: string | undefined,
	connectorRoom?: string,
): { name: string; content: string } | undefined {
	if (
		isExternalAgentAuthor(message, botId, externalAgentBotId, connectorRoom)
	) {
		const marker = EXTERNAL_MARKER.exec(message.content);
		if (marker?.[1])
			return {
				name: marker[1],
				content: message.content.slice(marker[0].length),
			};
		if (message.author.id !== botId) return;
	}
	if (message.webhookId || !message.author.bot || message.author.id !== botId)
		return;
	const content = sanitizeDiscordText(message.content).replace(/^[ \t]*/u, "");
	const marker = SIBLING_MARKER.exec(content);
	const name = marker?.[1]?.trim();
	if (marker && name)
		return {
			name: `${sanitizeDiscordLabel(name)} (another agent)`,
			content: content.slice(marker[0].length),
		};
}
