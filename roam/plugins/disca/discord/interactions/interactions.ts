import {
	ActionRowBuilder,
	ApplicationCommandType,
	type ButtonInteraction,
	type Client,
	ContextMenuCommandBuilder,
	type Interaction,
	type Message,
	type MessageContextMenuCommandInteraction,
	MessageFlags,
	ModalBuilder,
	type ModalSubmitInteraction,
	SlashCommandBuilder,
	type StringSelectMenuInteraction,
	TextInputBuilder,
	TextInputStyle,
} from "discord.js";
import type { DiscordInboundTurn } from "../contracts.ts";
import type { DiscaConfig } from "../config.ts";
import type { DiscordActivityEvent } from "../gateway/activity.ts";
import type {
	DiscordInteractionAction,
	DiscordInteractionStore,
} from "./interaction-store.ts";
import { discordPolicyChannelId, discordSurfaceAllowed } from "../policy.ts";
import type { FindManagedThreadParent } from "../threads/managed-threads.ts";
import { humanizeDiscordText, sanitizeDiscordLabel } from "../sanitize.ts";

const COMPONENT_ID = /^disca:(button|modal|select):([A-Za-z0-9_-]+)$/u;
const MODAL_SUBMIT_ID = /^disca:modal-submit:([A-Za-z0-9_-]+)$/u;
const ASK_MODAL_ID = /^disca:ask:([0-9]+)$/u;
const MODAL_FIELD = "disca-input";

/** Discord takes lowercase letters, digits, - and _ in a slash command, and 32 characters in either name. */
const slashName = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/gu, "-")
		.replace(/^-+|-+$/gu, "")
		.slice(0, 32) || "agent";
const askName = (name: string) => `Ask ${name}`.slice(0, 32).trim();

const commandsFor = (name: string) => [
	new SlashCommandBuilder()
		.setName(slashName(name))
		.setDescription(`Check on ${name}`.slice(0, 100))
		.addSubcommand((command) =>
			command
				.setName("status")
				.setDescription(`Is ${name} listening?`.slice(0, 100)),
		)
		.toJSON(),
	new ContextMenuCommandBuilder()
		.setName(askName(name))
		.setType(ApplicationCommandType.Message)
		.toJSON(),
];

export interface DiscordInteractionDependencies {
	config: DiscaConfig;
	managedThreadParent?: FindManagedThreadParent | undefined;
	store: DiscordInteractionStore;
	chatEnabled(): boolean;
	observe(event: DiscordActivityEvent): void;
	enqueue(turn: DiscordInboundTurn): boolean | Promise<boolean>;
	describeStatus(): string;
}

export async function registerDiscordCommands(
	client: Client<true>,
	name: string,
): Promise<void> {
	const commands = await client.application.commands.fetch();
	for (const body of commandsFor(name)) {
		const current = commands.find(
			(command) =>
				command.name === body.name &&
				command.type === (body.type ?? ApplicationCommandType.ChatInput),
		);
		if (current) await client.application.commands.edit(current.id, body);
		else await client.application.commands.create(body);
	}
}

export async function handleDiscordInteraction(
	interaction: Interaction,
	dependencies: DiscordInteractionDependencies,
): Promise<void> {
	const { name } = dependencies.config;
	if (
		!(
			interaction.isChatInputCommand() &&
			interaction.commandName === slashName(name)
		) &&
		!(
			interaction.isMessageContextMenuCommand() &&
			interaction.commandName === askName(name)
		) &&
		!("customId" in interaction && interaction.customId.startsWith("disca:"))
	)
		return;
	const policyChannelId = discordPolicyChannelId(
		dependencies.config,
		interaction.channel,
		dependencies.managedThreadParent,
	);
	if (
		!policyChannelId ||
		!discordSurfaceAllowed(
			dependencies.config,
			policyChannelId,
			!interaction.inGuild(),
			interaction.user.id,
		)
	) {
		if (interaction.isRepliable()) {
			await interaction.reply({
				content: `${name} is not available to you here.`,
				...ephemeral(interaction.inGuild()),
			});
		}
		return;
	}
	if (interaction.isChatInputCommand()) {
		await interaction.reply({
			content: dependencies.describeStatus(),
			...ephemeral(interaction.inGuild()),
		});
		return;
	}
	if (!dependencies.chatEnabled()) {
		observeInteraction(
			interaction,
			describeInteraction(interaction),
			"paused",
			dependencies,
		);
		await replyPaused(interaction, name);
		return;
	}
	if (interaction.isMessageContextMenuCommand()) {
		await showAskModal(interaction, name);
		return;
	}
	if (interaction.isButton()) {
		await handleButton(interaction, dependencies);
		return;
	}
	if (interaction.isStringSelectMenu()) {
		await handleSelect(interaction, dependencies);
		return;
	}
	if (interaction.isModalSubmit()) await handleModal(interaction, dependencies);
}

async function handleButton(
	interaction: ButtonInteraction,
	dependencies: DiscordInteractionDependencies,
): Promise<void> {
	const token = interaction.customId.match(COMPONENT_ID)?.[2];
	if (!token) return;
	const action = dependencies.store.peek(
		token,
		interaction.channelId,
		interaction.message.id,
	);
	if (!action) return await replyUnavailable(interaction);
	if (action.type === "modal") {
		await interaction.showModal(buildActionModal(token, action));
		return;
	}
	if (action.type !== "prompt") return await replyUnavailable(interaction);
	await interaction.deferReply(ephemeral(interaction.inGuild()));
	await queueDeferredInteraction(
		interaction,
		"Clicked a Discord button.",
		interaction.message,
		dependencies,
		action.prompt,
	);
}

async function handleSelect(
	interaction: StringSelectMenuInteraction,
	dependencies: DiscordInteractionDependencies,
): Promise<void> {
	const token = interaction.customId.match(COMPONENT_ID)?.[2];
	if (!token) return;
	const action = dependencies.store.peek(
		token,
		interaction.channelId,
		interaction.message.id,
	);
	if (action?.type !== "select") return await replyUnavailable(interaction);
	const prompts = interaction.values
		.map((value) => action.options[value])
		.filter((value): value is string => Boolean(value));
	if (prompts.length === 0) return await replyUnavailable(interaction);
	await interaction.deferReply(ephemeral(interaction.inGuild()));
	await queueDeferredInteraction(
		interaction,
		"Selected a Discord menu option.",
		interaction.message,
		dependencies,
		prompts.join("\n"),
	);
}

async function handleModal(
	interaction: ModalSubmitInteraction,
	dependencies: DiscordInteractionDependencies,
): Promise<void> {
	const askMessageId = interaction.customId.match(ASK_MODAL_ID)?.[1];
	if (askMessageId)
		return await handleAskModal(interaction, askMessageId, dependencies);

	const token = interaction.customId.match(MODAL_SUBMIT_ID)?.[1];
	if (!(token && interaction.channelId)) return;
	const action = dependencies.store.peek(
		token,
		interaction.channelId,
		interaction.message?.id,
	);
	if (!interaction.message) return await replyUnavailable(interaction);
	if (action?.type !== "modal") return await replyUnavailable(interaction);
	const answer = interaction.fields.getTextInputValue(MODAL_FIELD).trim();
	const body = answer || "[No text submitted]";
	const target = await fetchMessage(interaction, undefined);
	await interaction.deferReply(ephemeral(interaction.inGuild()));
	await queueDeferredInteraction(
		interaction,
		body,
		target,
		dependencies,
		action.prompt,
	);
}

async function showAskModal(
	interaction: MessageContextMenuCommandInteraction,
	name: string,
): Promise<void> {
	const input = new TextInputBuilder()
		.setCustomId(MODAL_FIELD)
		.setLabel("What would you like to know?")
		.setStyle(TextInputStyle.Paragraph)
		.setRequired(true)
		.setMaxLength(2_000);
	const modal = new ModalBuilder()
		.setCustomId(`disca:ask:${interaction.targetId}`)
		.setTitle(`Ask ${name} about this`.slice(0, 45))
		.addComponents(
			new ActionRowBuilder<TextInputBuilder>().addComponents(input),
		);
	await interaction.showModal(modal);
}

async function handleAskModal(
	interaction: ModalSubmitInteraction,
	messageId: string,
	dependencies: DiscordInteractionDependencies,
): Promise<void> {
	await interaction.deferReply(ephemeral(interaction.inGuild()));
	const target = await fetchMessage(interaction, messageId);
	if (!target) return await replyUnavailable(interaction);
	const question = interaction.fields.getTextInputValue(MODAL_FIELD).trim();
	await queueDeferredInteraction(interaction, question, target, dependencies);
}

async function queueDeferredInteraction(
	interaction:
		| ButtonInteraction
		| StringSelectMenuInteraction
		| ModalSubmitInteraction,
	body: string,
	target: Message | null,
	dependencies: DiscordInteractionDependencies,
	prompt?: string,
): Promise<void> {
	let queued: boolean;
	try {
		queued = await enqueueInteraction(
			interaction,
			body,
			target,
			dependencies,
			prompt,
		);
	} catch (error) {
		await interaction.editReply(
			`Could not pass this to ${dependencies.config.name}.`,
		);
		throw error;
	}
	if (!queued) return await replyBusy(interaction, dependencies.config.name);
	await interaction.editReply(`Passed to ${dependencies.config.name}.`);
}

async function enqueueInteraction(
	interaction:
		| ButtonInteraction
		| StringSelectMenuInteraction
		| ModalSubmitInteraction,
	body: string,
	target: Message | null,
	dependencies: DiscordInteractionDependencies,
	interactionPrompt?: string,
): Promise<boolean> {
	if (!interaction.channelId) return false;
	const targetId = target?.id ?? interaction.message?.id;
	if (targetId === interaction.channelId) return false;
	const actorName = interactionUserName(interaction);
	const channelLabel = interaction.guild
		? `${interaction.client.guilds.cache.size > 1 ? `${sanitizeDiscordLabel(interaction.guild.name)} ` : ""}#${channelName(interaction)}`
		: `DM with ${actorName}`;
	const handles = targetId
		? { [targetId]: { channelId: interaction.channelId, messageId: targetId } }
		: {};
	const turn: DiscordInboundTurn = {
		id: interaction.id,
		cause: "directed",
		audience: interaction.inGuild() ? "room" : "dm",
		actor:
			interaction.user.id === dependencies.config.ownerId
				? "owner"
				: "participant",
		actorId: interaction.user.id,
		channelId: interaction.channelId,
		channelLabel,
		senderName: actorName,
		sourceMessageId: interaction.id,
		replyToMessageId: targetId ?? interaction.id,
		body,
		...(interactionPrompt ? { interactionPrompt } : {}),
		receivedAt: new Date().toISOString(),
		context: target
			? [
					{
						kind: "reply",
						messageId: target.id,
						senderName:
							sanitizeDiscordLabel(
								target.author.displayName || target.author.username,
							) || "Unknown user",
						body: [
							humanizeDiscordText(target, target.content).trim() || "[No text]",
							...[...target.attachments.values()].map(
								(file) => `Attachment: ${sanitizeDiscordLabel(file.name)}`,
							),
						].join("\n"),
					},
				]
			: [],
		attachments: [],
		handles,
	};
	const queued = await dependencies.enqueue(turn);
	observeInteraction(
		interaction,
		body,
		queued ? "queued" : "full",
		dependencies,
		turn.channelLabel,
	);
	return queued;
}

function buildActionModal(
	token: string,
	action: Extract<DiscordInteractionAction, { type: "modal" }>,
): ModalBuilder {
	const input = new TextInputBuilder()
		.setCustomId(MODAL_FIELD)
		.setLabel(action.label)
		.setStyle(TextInputStyle.Paragraph)
		.setRequired(action.required)
		.setMaxLength(4_000);
	if (action.placeholder) input.setPlaceholder(action.placeholder);
	return new ModalBuilder()
		.setCustomId(`disca:modal-submit:${token}`)
		.setTitle(action.title)
		.addComponents(
			new ActionRowBuilder<TextInputBuilder>().addComponents(input),
		);
}

async function fetchMessage(
	interaction: ModalSubmitInteraction,
	messageId: string | undefined,
): Promise<Message | null> {
	if (!messageId) return interaction.message ?? null;
	if (!interaction.channel || !("messages" in interaction.channel)) return null;
	return await interaction.channel.messages.fetch(messageId).catch(() => null);
}

function channelName(interaction: Interaction): string {
	if (!interaction.channel) return "unknown-channel";
	return sanitizeDiscordLabel(
		("name" in interaction.channel ? interaction.channel.name : null) ??
			"unknown-channel",
	);
}

async function replyUnavailable(
	interaction:
		| ButtonInteraction
		| StringSelectMenuInteraction
		| ModalSubmitInteraction,
): Promise<void> {
	if (interaction.deferred) {
		await interaction.editReply("That action is no longer available.");
		return;
	}
	if (interaction.replied) return;
	await interaction.reply({
		content: "That action has expired. Ask for a new one.",
		...ephemeral(interaction.inGuild()),
	});
}

async function replyBusy(
	interaction:
		| ButtonInteraction
		| StringSelectMenuInteraction
		| ModalSubmitInteraction,
	name: string,
): Promise<void> {
	if (interaction.deferred) {
		await interaction.editReply(`${name} is paused or at capacity.`);
		return;
	}
	if (interaction.replied) return;
	await interaction.reply({
		content: `${name} is at capacity. Try again in a moment.`,
		...ephemeral(interaction.inGuild()),
	});
}

async function replyPaused(
	interaction: Interaction,
	name: string,
): Promise<void> {
	if (!interaction.isRepliable() || interaction.replied || interaction.deferred)
		return;
	await interaction.reply({
		content: `${name} is here, but not listening right now.`,
		...ephemeral(interaction.inGuild()),
	});
}

function observeInteraction(
	interaction: Interaction,
	body: string,
	disposition: DiscordActivityEvent["disposition"],
	dependencies: DiscordInteractionDependencies,
	label = interaction.guild
		? `${interaction.client.guilds.cache.size > 1 ? `${sanitizeDiscordLabel(interaction.guild.name)} ` : ""}#${channelName(interaction)}`
		: `DM with ${interactionUserName(interaction)}`,
): void {
	dependencies.observe({
		id: interaction.id,
		channelId: interaction.channelId ?? "",
		channelLabel: label,
		senderName: interactionUserName(interaction),
		body,
		occurredAt: interaction.createdTimestamp,
		disposition,
	});
}

function interactionUserName(interaction: Interaction): string {
	return (
		sanitizeDiscordLabel(
			interaction.user.displayName || interaction.user.username,
		) || "Unknown user"
	);
}

function describeInteraction(interaction: Interaction): string {
	if (interaction.isMessageContextMenuCommand()) return interaction.commandName;
	if (interaction.isButton()) return `Button: ${interaction.customId}`;
	if (interaction.isStringSelectMenu())
		return `Select: ${interaction.values.join(", ")}`;
	if (interaction.isModalSubmit()) return "Modal submitted";
	return "Discord interaction";
}

function ephemeral(inGuild: boolean): { flags?: MessageFlags.Ephemeral } {
	return inGuild ? { flags: MessageFlags.Ephemeral } : {};
}
