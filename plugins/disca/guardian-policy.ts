import { agentTool } from "@earendil-works/pi-roam/v1";
import { DiscaKind } from "./contract.ts";
import type {
	ActionClassifier,
	ActionPreset,
	SemanticAction,
} from "./shared/roam-guardian-policy/policy.ts";

const DISCORD_SEND = "discord_send";
const DISCA_CONTROL = "disca_control";
const REGISTERED_SEND = agentTool(DiscaKind.name, DISCORD_SEND);
const REGISTERED_CONTROL = agentTool(DiscaKind.name, DISCA_CONTROL);

export const DISCA_ACTION_CATALOG: readonly ActionPreset[] = [
	{
		action: "discord.send",
		label: "Discord: send message, reaction, or DM",
		targetPlaceholder: "#general or dm:...",
	},
	{
		action: "discord.control",
		label: "Discord: pause, resume, reconnect, or restart",
		targetPlaceholder: "restart",
	},
	{
		action: "discord.*",
		label: "Discord: all classified actions",
		targetPlaceholder: ".*",
	},
];

function strField(
	record: Readonly<Record<string, unknown>>,
	key: string,
): string | undefined {
	const value = record[key];
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed ? trimmed : undefined;
}

function previewText(text: string, max = 72): string {
	const collapsed = text.replace(/\s+/g, " ").trim();
	if (collapsed.length <= max) return collapsed;
	return `${collapsed.slice(0, max - 1)}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeSendDetail(args: Readonly<Record<string, unknown>>): string {
	const parts: string[] = [];
	const reaction = args["reaction"];
	if (isRecord(reaction)) {
		const emoji = strField(reaction, "emoji");
		parts.push(emoji ? `reaction ${emoji}` : "reaction");
	}
	const files = args["files"];
	if (Array.isArray(files) && files.length > 0) {
		parts.push(
			files.length === 1 ? "1 attachment" : `${files.length} attachments`,
		);
	}
	if (isRecord(args["poll"])) parts.push("poll");
	const text = strField(args, "message") ?? strField(args, "title");
	if (text) parts.push(previewText(text));
	return parts.join("; ").slice(0, 120);
}

function classifyDiscaCall(
	tool: string,
	args: Readonly<Record<string, unknown>>,
): readonly SemanticAction[] {
	try {
		if (tool === DISCORD_SEND || tool === REGISTERED_SEND) {
			if (Object.keys(args).length === 0) return [];
			const channel =
				strField(args, "channel") ??
				strField(args, "channel_id") ??
				strField(args, "user_id");
			const replyTo = strField(args, "replyTo") ?? strField(args, "reply_to");
			const target =
				channel ?? (replyTo ? `reply:${replyTo}` : "current channel");
			const detail = describeSendDetail(args);
			const summary = detail
				? `Discord: send to ${target} (${detail})`
				: `Discord: send to ${target}`;
			return [{ action: "discord.send", target, summary }];
		}

		if (tool === DISCA_CONTROL || tool === REGISTERED_CONTROL) {
			const action = strField(args, "action");
			if (!action || action === "status") return [];
			return [
				{
					action: "discord.control",
					target: action,
					summary: `Discord: ${action} bot connection`,
				},
			];
		}

		return [];
	} catch {
		return [];
	}
}

export const DISCA_GUARDIAN_CLASSIFIER: ActionClassifier = {
	tools: [DISCORD_SEND, REGISTERED_SEND, DISCA_CONTROL, REGISTERED_CONTROL],
	classify: (tool, args) => classifyDiscaCall(tool, args),
};
