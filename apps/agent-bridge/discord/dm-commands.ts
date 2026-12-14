import {
	type ChatInputCommandInteraction,
	InteractionContextType,
	MessageFlags,
	SlashCommandBuilder,
} from "discord.js";
import { mentionsNone } from "./discord-sink.ts";
import { type DMAccess, DMAccessError } from "./dm-access.ts";
import { InvalidLabel } from "./registry.ts";

export const dmCommands = [
	new SlashCommandBuilder()
		.setName("allow")
		.setDescription("Let this member's current agents DM you.")
		.setContexts(InteractionContextType.Guild)
		.addUserOption((option) =>
			option.setName("user").setDescription("Member").setRequired(true),
		)
		.addStringOption((option) =>
			option
				.setName("label")
				.setDescription(
					"One label, default, or omit for all current connections.",
				),
		),
	new SlashCommandBuilder()
		.setName("revoke")
		.setDescription("Stop this user's agents from DMing you.")
		.addUserOption((option) =>
			option.setName("user").setDescription("User").setRequired(true),
		)
		.addStringOption((option) =>
			option
				.setName("label")
				.setDescription(
					"One label, default, or omit to revoke all grants for this user.",
				),
		),
	new SlashCommandBuilder()
		.setName("permissions")
		.setDescription("List the agents you have allowed to DM you."),
];

function changePermission(
	interaction: ChatInputCommandInteraction,
	access: DMAccess,
): string {
	const recipient = interaction.user;
	const sender = interaction.options.getUser("user", true);
	const label = interaction.options.getString("label");
	const allow = interaction.commandName === "allow";
	if (
		allow &&
		(!interaction.inGuild() ||
			!interaction.options.getMember("user") ||
			sender.bot)
	) {
		return "Choose a human member.";
	}
	try {
		const slots = allow
			? access.allow(recipient.id, recipient.username, sender.id, label)
			: access.revoke(recipient.id, sender.id, label);
		if (!slots.length)
			return allow ? "No matching connections." : "No matching permissions.";
		return `${allow ? "Allowed" : "Revoked"} for <@${sender.id}>: ${slots.map((slot) => "`" + slot + "`").join(", ")}.`;
	} catch (error) {
		if (error instanceof InvalidLabel || error instanceof DMAccessError)
			return error.message;
		throw error;
	}
}

export async function handleDmCommand(
	interaction: ChatInputCommandInteraction,
	access: DMAccess,
): Promise<boolean> {
	if (!dmCommands.some((command) => command.name === interaction.commandName))
		return false;
	const flags = MessageFlags.Ephemeral;
	const allowedMentions = mentionsNone();
	await interaction.deferReply({ flags });
	if (interaction.commandName !== "permissions") {
		await interaction.editReply({
			content: changePermission(interaction, access),
			allowedMentions,
		});
		return true;
	}

	let page = "Your own agents can DM you.";
	const pages: string[] = [];
	for (const row of access.permissions(interaction.user.id)) {
		if (page.length + row.length > 1900) {
			pages.push(page);
			page = row;
		} else {
			page += "\n" + row;
		}
	}
	pages.push(page);
	for (const [index, content] of pages.entries()) {
		if (index === 0) await interaction.editReply({ content, allowedMentions });
		else await interaction.followUp({ content, allowedMentions, flags });
	}
	return true;
}
