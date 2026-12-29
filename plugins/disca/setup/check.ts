import type { AgentSettings } from "../contract.ts";
import { hasExternalAgentMarker } from "../discord/sibling.ts";

const ID = /^[1-9]\d{0,19}$/u;

/** What still stops these settings from working, in words a person can act on. Empty: nothing. */
export function problems({
	discord,
	timeZone,
	files,
}: AgentSettings): string[] {
	const found: string[] = [];
	const ids = [
		["Owner", discord.ownerId],
		["Direct messages", discord.dmUserId],
		["Shared channel", discord.bridgeChannelId],
		["Other agents’ bot", discord.externalAgentBotId],
		...discord.allowedUserIds.map((id) => ["Allowed people", id]),
		...discord.allowedChannelIds.map((id) => ["Channels", id]),
		...discord.excludedChannelIds.map((id) => ["Ignored channels", id]),
	] as const;
	for (const [label, id] of ids)
		if (id && !ID.test(id)) found.push(`${label}: ${id} is not a Discord ID.`);
	if (discord.wakeMax < discord.wakeMin)
		found.push("Wake after: the second number has to be at least the first.");
	if (discord.wakeMax > discord.maxQueue)
		found.push("Wake after: cannot be more than the waiting messages allowed.");
	if (discord.maxTotalMb < discord.maxFileMb)
		found.push("Files: the total has to be at least one file’s size.");
	if (discord.bridgePort > 0 !== Boolean(discord.bridgeChannelId))
		found.push("Shared connection: set the port and the channel together.");
	if (
		discord.connection === "gateway" &&
		discord.bridgeLabel &&
		!hasExternalAgentMarker(`[${discord.bridgeLabel}]`)
	)
		found.push(
			"Label on posts: use a name and the agent, such as Sam’s Disca with a plain apostrophe: Sam's Disca.",
		);
	try {
		new Intl.DateTimeFormat("en", { timeZone });
	} catch {
		found.push(
			`Time zone: ${timeZone} is not one, use for example Europe/London.`,
		);
	}
	if (
		files.some(
			(file) => file.startsWith("/") || file.split(/[\\/]/u).includes(".."),
		)
	)
		found.push("Files: use paths inside the working folder.");
	return found;
}

/** What is missing before the bot can connect. */
export function missing(
	{ discord }: AgentSettings,
	saved: { bot: boolean; bridge: boolean },
): string[] {
	const own = discord.connection === "own";
	return [
		...(own && !saved.bot ? ["the bot token"] : []),
		...(!discord.ownerId ? ["your Discord user ID as the owner"] : []),
		...(own &&
		discord.channelPolicy === "channels" &&
		!discord.allowedChannelIds.length
			? ["at least one channel"]
			: []),
		...(!own && !discord.bridgePort ? ["the gateway’s port and channel"] : []),
		...(!own && !discord.bridgeLabel ? ["the label on its posts"] : []),
		...((!own || discord.bridgePort > 0) && !saved.bridge
			? ["the shared connection’s secret"]
			: []),
	];
}
