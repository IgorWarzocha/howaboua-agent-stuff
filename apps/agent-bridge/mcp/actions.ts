import type { PluginEnv } from "./relay.ts";

type Rule =
	| {
			type: "array";
			items: Rule;
			minItems: number;
			maxItems: number;
			description?: string;
	  }
	| { type: "boolean"; description?: string }
	| { type: "integer"; minimum: number; maximum: number; description?: string }
	| {
			type: "string";
			description?: string;
			pattern?: string;
			minLength?: number;
			maxLength?: number;
			enum?: string[];
	  };

export const id: Rule = { type: "string", pattern: "^[0-9]{1,20}$" };
const request_id: Rule = {
	type: "string",
	description: "Unique per send",
	pattern: "^[A-Za-z0-9._:-]{1,128}$",
};
const text: Rule = { type: "string", minLength: 1, maxLength: 1900 };
const emoji: Rule = { type: "string", enum: ["👀", "✅", "❌", "⏳", "👍"] };

export function schema(
	properties: Record<string, Rule>,
	optional: string[] = [],
) {
	return {
		type: "object",
		properties,
		required: Object.keys(properties).filter((key) => !optional.includes(key)),
		additionalProperties: false,
	};
}

function action(
	name: string,
	description: string,
	properties: Record<string, Rule>,
	readOnlyHint = false,
	optional: string[] = [],
) {
	return {
		path: name === "post" ? "post_to_room" : name,
		failure: readOnlyHint
			? "Discord data unavailable."
			: "Discord action unconfirmed.",
		tool: {
			name: "discord_" + name,
			description,
			annotations: { readOnlyHint, openWorldHint: true },
			inputSchema: schema(properties, optional),
		},
	};
}

const direct = [
	action("recipients", "Self and opted-in users", {}, true),
	action("dm", "ID from discord_recipients", {
		recipient_id: id,
		text,
		request_id,
	}),
];
const rooms = [
	action(
		"read_room",
		"Channel history. after: message ID",
		{
			room: id,
			limit: { type: "integer", minimum: 1, maximum: 100 },
			after: id,
		},
		true,
		["limit", "after"],
	),
	action(
		"post",
		"Channel message or direct reply",
		{ room: id, text, request_id, reply_to: id },
		false,
		["reply_to"],
	),
	action("react", "Emoji on a channel message", {
		room: id,
		message_id: id,
		emoji,
	}),
];

function wakeWords(platforms: string[]) {
	const targets = [
		...(platforms.includes("discord") ? ["Discord channel ID"] : []),
		...(platforms.includes("whatsapp") ? ["WhatsApp alias from list"] : []),
	];
	return {
		path: "wake_words",
		failure: "Wake phrases unavailable.",
		tool: {
			name: "wake_words",
			description: "Global or per chat",
			annotations: { readOnlyHint: false, openWorldHint: true },
			inputSchema: schema(
				{
					platform: { type: "string", enum: platforms },
					action: { type: "string", enum: ["list", "add", "remove", "test"] },
					chat: {
						type: "string",
						description: targets.join(" or ") + ". Omit for global",
					},
					phrases: {
						type: "array",
						description:
							"Case-insensitive literals, 2–64 characters after normalization",
						minItems: 1,
						maxItems: 16,
						items: { type: "string" },
					},
					text: { type: "string", description: "Test message" },
				},
				["chat", "phrases", "text"],
			),
		},
	};
}

const githubWatches = [
	{
		path: "watches",
		failure: "GitHub watches unavailable.",
		tool: {
			name: "github_list_watches",
			description: "Repositories, events and polling intervals",
			annotations: { readOnlyHint: true, openWorldHint: false },
			inputSchema: schema({}),
		},
	},
	{
		path: "watches",
		failure: "Watch change unconfirmed.",
		tool: {
			name: "github_update_watch",
			description: "Add and resume start now",
			annotations: { readOnlyHint: false, openWorldHint: true },
			inputSchema: schema(
				{
					action: {
						type: "string",
						enum: ["add", "pause", "resume", "remove", "poll"],
					},
					repo: {
						type: "string",
						description: "owner/repo",
						pattern: "^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$",
					},
					event: {
						type: "string",
						enum: ["issues", "issue_comment"],
						description: "Issue openings or new comments",
					},
					minutes: {
						type: "integer",
						minimum: 0,
						maximum: 525600,
						description: "Poll interval: 0 off, 5+ on. Optional for add",
					},
				},
				["minutes"],
			),
		},
	},
];

export function ownerActions(env: PluginEnv) {
	const platforms = [];
	if (env.DOT_RELAY_URL && env.DOT_RELAY_TOKEN) platforms.push("discord");
	if (env.DOT_RELAY_URL && env.DOT_WHATSAPP_MANAGEMENT_TOKEN)
		platforms.push("whatsapp");
	return [
		...(platforms.includes("discord") ? direct : []),
		...(env.DISCORD_ROOM_URL && env.DISCORD_ROOM_TOKEN ? rooms : []),
		...(platforms.length ? [wakeWords(platforms)] : []),
		...(env.DOT_GITHUB_URL && env.DOT_GITHUB_MANAGEMENT_TOKEN
			? githubWatches
			: []),
	];
}
export const roomPath = (path: string) =>
	rooms.some((entry) => entry.path === path);

function valid(rule: Rule, value: unknown): boolean {
	if (rule.type === "array")
		return (
			Array.isArray(value) &&
			value.length >= rule.minItems &&
			value.length <= rule.maxItems &&
			value.every((item) => valid(rule.items, item))
		);
	if (rule.type === "boolean") return typeof value === "boolean";
	if (rule.type === "integer")
		return (
			typeof value === "number" &&
			Number.isInteger(value) &&
			value >= rule.minimum &&
			value <= rule.maximum
		);
	return (
		typeof value === "string" &&
		!!value.trim() &&
		(!rule.pattern || new RegExp(rule.pattern).test(value)) &&
		(!rule.maxLength || value.length <= rule.maxLength) &&
		(!rule.enum || rule.enum.includes(value))
	);
}

export function invalidArguments(
	{ properties, required }: ReturnType<typeof schema>,
	args: Record<string, unknown>,
) {
	return (
		required.some((key) => !Object.hasOwn(args, key)) ||
		Object.entries(args).some(
			([key, v]) =>
				!Object.hasOwn(properties, key) || !valid(properties[key], v),
		)
	);
}
