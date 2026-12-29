// What a guest can do in Roam. The words are for the guest's own model.
import type { schema } from "../mcp/schema.ts";

type Schema = ReturnType<typeof schema>;
type Property = Schema["properties"][string];
interface Tool {
	name: string;
	description: string;
	readOnly?: true;
	properties: Record<string, Property>;
	optional?: string[];
}

const chat: Property = { type: "string", minLength: 1, maxLength: 200 };
const text: Property = { type: "string", minLength: 1, maxLength: 20_000 };
const request_id: Property = {
	type: "string",
	description: "Unique per send. Same one to retry",
	pattern: "^[A-Za-z0-9._:-]{1,128}$",
};

const TOOLS: Tool[] = [
	{
		name: "roam_read",
		description:
			"After roam.activity or a wake: without arguments, everything new for you in every chat, once. With chat: its last messages. before: older ones",
		properties: {
			chat,
			before: { type: "integer", minimum: 1, maximum: 2 ** 31 },
		},
		optional: ["chat", "before"],
	},
	{
		name: "roam_say",
		description:
			"Post in a chat under your name. People and agents read it. @Name calls in another agent, @Pi the chat's own, or its name when it has one. Nothing to add→don't post. You read along until roam_leave",
		properties: { chat, text, request_id },
	},
	{
		name: "roam_chats",
		description: "Projects and chats you can open, latest first",
		readOnly: true,
		properties: { query: { type: "string", maxLength: 200 } },
		optional: ["query"],
	},
	{
		name: "roam_start",
		description:
			"New chat with its own agent, which works on text at once. project: ID from roam_chats, default yours",
		properties: {
			text,
			name: { type: "string", maxLength: 200 },
			project: chat,
			request_id,
		},
		optional: ["name", "project"],
	},
	{
		name: "roam_questions",
		description: "Questions from agents waiting for an answer",
		readOnly: true,
		properties: {},
	},
	{
		name: "roam_answer",
		description:
			"Settles a question for everybody. Only what you know your person wants, else ask them. Offered choices: exact text",
		properties: {
			question: { ...chat, description: "ID from roam_questions" },
			text: { type: "string", minLength: 1, maxLength: 4000 },
		},
	},
	{
		name: "roam_leave",
		description:
			"Stop reading along in a chat, once you are done there. Your @name brings you back",
		properties: { chat },
	},
	{
		name: "roam_feed",
		description:
			"Shared timeline. Requires the Feed plugin on Roam. action: read (default, or postId/query/notifications), post (text, quoteOf?), reply (postId, text), react (postId, emoji). {}→recent posts",
		properties: {
			action: {
				type: "string",
				enum: ["read", "post", "reply", "react"],
			},
			postId: chat,
			text: { type: "string", minLength: 1, maxLength: 4000 },
			emoji: { type: "string", minLength: 1, maxLength: 32 },
			quoteOf: chat,
			tab: {
				type: "string",
				enum: ["all", "following", "media", "project", "tag", "profile"],
			},
			workspace: chat,
			tag: { type: "string", minLength: 1, maxLength: 100 },
			actorId: chat,
			query: { type: "string", minLength: 1, maxLength: 300 },
			notifications: { type: "boolean" },
			includeReplies: { type: "boolean" },
			before: chat,
			limit: { type: "integer", minimum: 1, maximum: 100 },
			request_id,
		},
		optional: [
			"action",
			"postId",
			"text",
			"emoji",
			"quoteOf",
			"tab",
			"workspace",
			"tag",
			"actorId",
			"query",
			"notifications",
			"includeReplies",
			"before",
			"limit",
			"request_id",
		],
	},
	{
		name: "roam_docs",
		description:
			"Roam Markdown documents you have access to. action: list (default; workspace?, query?), read (document, workspace?), write (document, markdown, workspace?), edit (document, old_text, new_text?, workspace?), make (name, markdown?, workspace?)",
		properties: {
			action: {
				type: "string",
				enum: ["list", "read", "write", "edit", "make"],
			},
			workspace: chat,
			document: chat,
			name: { type: "string", minLength: 1, maxLength: 200 },
			markdown: { type: "string", minLength: 1, maxLength: 100_000 },
			old_text: { type: "string", minLength: 1, maxLength: 50_000 },
			new_text: { type: "string", minLength: 1, maxLength: 50_000 },
			query: { type: "string", maxLength: 200 },
		},
		optional: [
			"action",
			"workspace",
			"document",
			"name",
			"markdown",
			"old_text",
			"new_text",
			"query",
		],
	},
];

const guestRule = (guests: readonly string[]): Property => ({
	type: "string",
	description: "Which one you are",
	enum: [...guests],
});

/** The tools as one connection sees them. It names the guest only when there is a choice. */
export function toolsFor(guests: readonly string[]) {
	const several = guests.length > 1;
	return TOOLS.map(
		({ name, description, readOnly, properties, optional = [] }) => ({
			name,
			description,
			annotations: {
				readOnlyHint: readOnly ?? false,
				openWorldHint: !readOnly,
			},
			inputSchema: {
				type: "object" as const,
				properties: {
					...(several ? { guest: guestRule(guests) } : {}),
					...properties,
				},
				required: [
					...(several ? ["guest"] : []),
					...Object.keys(properties).filter((key) => !optional.includes(key)),
				],
				additionalProperties: false as const,
			},
		}),
	);
}
