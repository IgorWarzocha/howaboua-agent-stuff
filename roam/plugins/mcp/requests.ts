// What the plugin asks people, in the conversation and the Inbox.
import {
	arr,
	bool,
	editor,
	invalid,
	map,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	unknown,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { McpServerId } from "./contract.ts";
import { McpFilesId } from "./files-kind.ts";
import { mcpPlugin } from "./plugin.ts";
import { ValueName } from "./sent-values.ts";
import {
	type InputRequest,
	inputResponse,
	readInputRequest,
} from "./shared/input.ts";
import type { JsonObject } from "./shared/protocol.ts";

const Question = obj({
	server: str(),
	tool: str(),
	/** The question as the server sent it, read again wherever it is shown or checked. */
	params: unknown(),
});
export type Question = Static<typeof Question>;

const QuestionAnswer = obj({
	action: oneOf("accept", "decline"),
	content: opt(map(unknown())),
});
export type QuestionAnswer = Static<typeof QuestionAnswer>;

export const questionOf = ({ params, server }: Question): InputRequest =>
	readInputRequest(server, params);

/** The answer as it goes to the server; throws when it doesn't fit the question. */
export function answerFor(
	question: InputRequest,
	{ action, content }: QuestionAnswer,
): JsonObject {
	if (action === "decline") return { action };
	return inputResponse(question, {
		action,
		content: (content ?? {}) as NonNullable<
			Extract<
				Parameters<typeof inputResponse>[1],
				{ action: "accept" }
			>["content"]
		>,
	});
}

export const QuestionRequest = mcpPlugin.request("question", {
	version: 1,
	input: Question,
	answer: QuestionAnswer,
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	answeredBy: { atLeast: participant },
	title: "MCP server question",
	describe: ({ server }) => `${server} asks`,
	validateAnswer: (question, answer) => {
		try {
			answerFor(questionOf(question), answer);
		} catch (error) {
			throw invalid(
				"args",
				error instanceof Error ? error.message : String(error),
			);
		}
	},
});

/** Approves exactly the files the version stands for. The agent can't answer its own request. */
export const SkillRequest = mcpPlugin.request("skill", {
	version: 1,
	input: obj({
		/** Which server, for whoever reads the request later. */
		from: str(),
		server: str(),
		skill: str(),
		description: str(),
		instructions: str(),
		files: arr(str()),
		dynamic: bool(),
		changed: bool(),
	}),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	answeredBy: { atLeast: editor },
	title: "Load a skill",
	describe: ({ server, skill }) => `Load ${skill} from ${server}?`,
});

/** `workspace` is where the form reaches the server: signing in takes the person's own Edit there. */
export const SignInRequest = mcpPlugin.request("sign-in", {
	version: 1,
	input: obj({ server: McpServerId, workspace: WorkspaceId }),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: editor },
	title: "Sign in to an MCP server",
	describe: () => "Sign in to an MCP server",
	waiting: "Waiting for a person to sign in",
});

/** Asks a person to sign in to an HTTP server declared in mcp.json. */
export const FileSignInRequest = mcpPlugin.request("file-sign-in", {
	version: 1,
	input: obj({
		files: McpFilesId,
		workspace: WorkspaceId,
		session: SessionId,
		link: str(),
		key: str(),
		name: str(),
	}),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: editor },
	title: "Sign in to an mcp.json server",
	describe: ({ name }) => `Sign in to ${name}`,
	waiting: "Waiting for a person to sign in",
});

/** Asks a person to store API keys, headers, or environment variables in the server's Vault. */
export const ValuesRequest = mcpPlugin.request("values", {
	version: 1,
	input: obj({
		server: McpServerId,
		workspace: WorkspaceId,
		names: arr(ValueName, { max: 20 }),
	}),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: editor },
	title: "Provide MCP server credentials",
	describe: () => "Provide MCP server credentials",
	waiting: "Waiting for a person to save credentials",
});
