import { event as roamEvent } from "../roam/mcp.ts";
import { id } from "./actions.ts";
import type { PluginEnv } from "./relay.ts";
import { schema } from "./schema.ts";

const issueId = "[A-Za-z0-9-]+/[A-Za-z0-9._-]+#[1-9][0-9]*";
const catalog = [
	{
		label: "Discord",
		key: "discord",
		base: "DOT_RELAY_URL",
		token: "DOT_RELAY_TOKEN",
		payloadSchema: schema({ id }),
		prefix: "",
		event: "discord.mention",
		limit: 8000,
		readFailure: "Mention unavailable.",
		replyFailure: "Delivery unconfirmed.",
		description: "Channel or DM → discord_read(data.id)",
		read: "Verified author and conversation context",
		reply: "Original channel or DM by mention ID",
	},
	{
		label: "WhatsApp",
		key: "whatsapp",
		base: "DOT_RELAY_URL",
		token: "DOT_WHATSAPP_TOKEN",
		payloadSchema: schema({ id }),
		prefix: "whatsapp/",
		event: "whatsapp.wake",
		limit: 4000,
		readFailure: "WhatsApp wake unavailable.",
		replyFailure: "Delivery unconfirmed.",
		description: "Wake phrase or quoted reply → whatsapp_read(data.id)",
		read: "Trigger and chat context",
		reply: "Once per wake ID within 30 minutes",
	},
	{
		label: "GitHub",
		key: "github",
		base: "DOT_GITHUB_URL",
		token: "DOT_GITHUB_TOKEN",
		prefix: "",
		event: "github.issue_opened",
		description: "data.id = owner/repo#number",
		payloadSchema: schema({
			id: { type: "string", pattern: "^" + issueId + "$" },
		}),
	},
	{
		label: "GitHub comments",
		key: "github",
		base: "DOT_GITHUB_URL",
		token: "DOT_GITHUB_TOKEN",
		prefix: "comments/",
		event: "github.issue_comment_created",
		description: "data.id = owner/repo#number:commentId",
		payloadSchema: schema({
			id: { type: "string", pattern: "^" + issueId + ":[1-9][0-9]*$" },
		}),
	},
	{
		label: "Herdr",
		key: "herdr",
		base: "DOT_HERDR_URL",
		token: "DOT_HERDR_TOKEN",
		prefix: "",
		event: "herdr.activity",
		description:
			"Job → herdr_result(data.id). user_message indicates shared chat activity",
		payloadSchema: {
			...schema({
				id: { type: "string", pattern: "^(job|watch)-[a-f0-9]{32}$" },
				outcome: {
					type: "string",
					enum: [
						"completed",
						"blocked",
						"failed",
						"disconnected",
						"recovered",
						"user_message",
					],
				},
			}),
			not: {
				properties: {
					id: { pattern: "^watch-" },
					outcome: { const: "user_message" },
				},
			},
		},
	},
	{
		label: "Roam",
		key: "roam",
		base: "DOT_ROAM_URL",
		token: "DOT_ROAM_TOKEN",
		prefix: "",
		event: roamEvent.name,
		description: roamEvent.description,
		payloadSchema: roamEvent.payloadSchema,
	},
] as const;
type Connector = (typeof catalog)[number];
export const enabled = (env: PluginEnv) =>
	catalog.filter(
		({ event, base, token }) =>
			env[token] &&
			env[base] &&
			(event !== "github.issue_comment_created" ||
				env.DOT_GITHUB_COMMENTS === "1"),
	);
export const events = (connectors: Connector[]) =>
	connectors.map(({ event: name, description, payloadSchema }) => ({
		name,
		description,
		delivery: ["webhook"],
		inputSchema: schema({}),
		payloadSchema,
	}));
export const eventTools = (connectors: Connector[]) =>
	connectors
		.filter((connector) => "read" in connector)
		.flatMap(
			({
				key,
				read,
				reply,
				limit,
				prefix,
				label,
				readFailure,
				replyFailure,
			}) => [
				{
					path: prefix + "read",
					label,
					failure: readFailure,
					tool: {
						name: key + "_read",
						description: read,
						annotations: { readOnlyHint: true },
						inputSchema: schema({ id }),
					},
				},
				{
					path: prefix + "reply",
					label,
					failure: replyFailure,
					tool: {
						name: key + "_reply",
						description: reply,
						annotations: { readOnlyHint: false, openWorldHint: true },
						inputSchema: schema({
							id,
							text: { type: "string", minLength: 1, maxLength: limit },
						}),
					},
				},
			],
		);
