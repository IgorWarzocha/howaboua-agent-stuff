import {
	type ChatInputCommandInteraction,
	MessageFlags,
	SlashCommandBuilder,
} from "discord.js";
import type { ConnectorCatalog } from "./connectors/catalog.ts";
import { DotConnector } from "./connectors/dot.ts";
import { InvalidConfig } from "../shared/connectors/http.ts";
import { mentionsNone } from "./discord-sink.ts";
import {
	InvalidLabel,
	LinkLimitError,
	parseLabel,
	type Registry,
	SlotOccupied,
} from "./registry.ts";
import type { Link } from "./types.ts";

const connectorOptions = {
	email:
		"Grokbot address on mail.grokbot.com. Plain is bot; name+tag is routine.",
	tag: "Grokbot plus-tag. Builds name+tag@ from a plain address.",
	url: "HTTPS URL for Grok Bot webhook, webhook, Hermes, or OpenClaw.",
	secret: "HMAC secret for webhook or Hermes. Never shown in status.",
	token: "Grok Bot sender key or OpenClaw hook token. Never shown in status.",
	agent_id: "Optional OpenClaw agentId.",
};

export function commandDefinitions(connectors: ConnectorCatalog) {
	const connect = new SlashCommandBuilder()
		.setName("connect")
		.setDescription("Connect an agent. type chooses an available connector.")
		.addStringOption((option) =>
			option
				.setName("type")
				.setDescription("Which agent receives your mentions.")
				.setRequired(true)
				.addChoices(
					...Array.from(connectors.keys(), (name) => ({ name, value: name })),
				),
		)
		.addStringOption((option) =>
			option
				.setName("label")
				.setDescription(
					"Keyword after the mention that selects this link. Omit for the default.",
				),
		);
	for (const [name, description] of Object.entries(connectorOptions)) {
		connect.addStringOption((option) =>
			option.setName(name).setDescription(description),
		);
	}
	const disconnect = new SlashCommandBuilder()
		.setName("disconnect")
		.setDescription("Remove one label, the default link, or every link.")
		.addStringOption((option) =>
			option.setName("label").setDescription("Remove only this labeled link."),
		)
		.addBooleanOption((option) =>
			option
				.setName("only_default")
				.setDescription("Remove only the unlabeled default link."),
		);
	const status = new SlashCommandBuilder()
		.setName("status")
		.setDescription("Show your connected agents, labels, and addresses.");
	return [connect, disconnect, status];
}

interface CommandResult {
	message: string;
	ok: boolean;
}

async function revoke(
	connectors: ConnectorCatalog,
	removed: Link[],
	result: CommandResult,
): Promise<CommandResult> {
	const dot = connectors.get("dot");
	let failed = false;
	for (const link of removed) {
		if (
			link.connectorType === "dot" &&
			(!(dot instanceof DotConnector) || !(await dot.revoke(link.config)))
		)
			failed = true;
	}
	return failed
		? {
				ok: false,
				message: result.message + " Dot relay revocation was not confirmed.",
			}
		: result;
}

export async function connectAccount(
	registry: Registry,
	connectors: ConnectorCatalog,
	userId: string,
	type: string,
	label: string | null,
	options: Record<string, string>,
): Promise<CommandResult> {
	const connector = connectors.get(type);
	if (!connector) {
		const known = [...connectors.keys()].join(", ") || "none";
		return {
			ok: false,
			message: `Unknown connector \`${type}\`. Choose one of: ${known}.`,
		};
	}
	try {
		const parsed = parseLabel(label);
		const config = connector.validate(options);
		if (connector instanceof DotConnector) {
			return {
				ok: true,
				message: await connector.pair(registry, userId, parsed),
			};
		}
		const { result, removed } = registry.removedLinks(userId, () =>
			registry.upsert(userId, parsed, connector.type, config),
		);
		const verb = result === "updated" ? "Updated" : "Connected";
		const where =
			parsed === null ? "as the default" : `with label \`${parsed}\``;
		return revoke(connectors, removed, {
			ok: true,
			message: `${verb} ${connector.type} ${connector.describe(config)} ${where}.`,
		});
	} catch (error) {
		if (
			error instanceof InvalidConfig ||
			error instanceof InvalidLabel ||
			error instanceof LinkLimitError ||
			error instanceof SlotOccupied
		) {
			return { ok: false, message: error.message };
		}
		throw error;
	}
}

function disconnect(
	registry: Registry,
	userId: string,
	label: string | null,
	onlyDefault: boolean,
): CommandResult {
	if (onlyDefault) {
		if (label !== null)
			return { ok: false, message: "Pass a label or only_default, not both." };
		return registry.deleteDefault(userId)
			? { ok: true, message: "Removed your default link." }
			: { ok: false, message: "You do not have a default link." };
	}
	if (label !== null) {
		const parsed = parseLabel(label);
		return parsed && registry.deleteLabel(userId, parsed)
			? { ok: true, message: `Removed the link labeled \`${parsed}\`.` }
			: { ok: false, message: `You do not have a link labeled \`${parsed}\`.` };
	}
	const count = registry.deleteAll(userId);
	return count
		? {
				ok: true,
				message: `Removed all ${count} ${count === 1 ? "link" : "links"}.`,
			}
		: { ok: false, message: "You do not have any links. Use `/connect`." };
}

export async function disconnectAccount(
	registry: Registry,
	connectors: ConnectorCatalog,
	userId: string,
	label: string | null,
	onlyDefault: boolean,
): Promise<CommandResult> {
	try {
		const { result, removed } = registry.removedLinks(userId, () =>
			disconnect(registry, userId, label, onlyDefault),
		);
		return revoke(connectors, removed, result);
	} catch (error) {
		if (error instanceof InvalidLabel)
			return { ok: false, message: error.message };
		throw error;
	}
}

export function statusAccount(
	registry: Registry,
	connectors: ConnectorCatalog,
	userId: string,
): CommandResult {
	const links = registry.listLinks(userId);
	if (!links.length)
		return {
			ok: true,
			message: "You have not connected an agent. Use `/connect`.",
		};
	const lines = [
		"The first word after the mention selects a label. Anything else uses the default link.",
	];
	links.sort((a, b) => ((a.label ?? "") < (b.label ?? "") ? -1 : 1));
	for (const { label, connectorType, config } of links) {
		const shown =
			connectors.get(connectorType)?.describe(config) ?? connectorType;
		lines.push(`- ${connectorType} · ${label ?? "default"} · ${shown}`);
	}
	return { ok: true, message: lines.join("\n") };
}

function runCommand(
	interaction: ChatInputCommandInteraction,
	registry: Registry,
	connectors: ConnectorCatalog,
) {
	const { commandName, options, user } = interaction;
	if (commandName === "status")
		return statusAccount(registry, connectors, user.id);
	const label = options.getString("label");
	if (commandName === "disconnect") {
		return disconnectAccount(
			registry,
			connectors,
			user.id,
			label,
			options.getBoolean("only_default") ?? false,
		);
	}
	const values: Record<string, string> = {};
	for (const name of Object.keys(connectorOptions)) {
		const value = options.getString(name)?.trim();
		if (value) values[name] = value;
	}
	return connectAccount(
		registry,
		connectors,
		user.id,
		options.getString("type", true),
		label,
		values,
	);
}

export async function handleCommand(
	interaction: ChatInputCommandInteraction,
	registry: Registry,
	connectors: ConnectorCatalog,
): Promise<void> {
	if (!["connect", "disconnect", "status"].includes(interaction.commandName))
		return;
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	let content: string;
	try {
		const result = await runCommand(interaction, registry, connectors);
		console.info("command user=%s ok=%s", interaction.user.id, result.ok);
		content = result.message;
	} catch (error) {
		console.error(
			"command failed user=%s error=%s",
			interaction.user.id,
			error instanceof Error ? error.name : "unknown",
		);
		content = "Command failed. Check /status before retrying.";
	}
	await interaction.editReply({ content, allowedMentions: mentionsNone() });
}
