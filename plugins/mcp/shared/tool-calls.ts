// Tool calls and the ways they can end: with a result, as a task that goes on, or with a question first.
import type { CallToolResult } from "@earendil-works/pi-mcp";
import { McpError } from "../mcp-client.ts";
import type { McpConnection, RequestOptions } from "./connection.ts";
import type { JsonObject } from "./protocol.ts";
import { HANDED_OVER } from "./request-tap.ts";
import { HEADER_MISMATCH } from "./session.ts";
import { readInputRequests, readTask, type Task } from "./tasks.ts";

export type ToolOutcome =
	| { readonly kind: "complete"; readonly result: CallToolResult }
	| { readonly kind: "task"; readonly task: Task };

/** A round of a tool call: over, or waiting for answers to send with the next one. */
export type ToolRound =
	| ToolOutcome
	| {
			readonly kind: "input";
			readonly requests: Readonly<
				Record<string, { readonly method: string; readonly params: unknown }>
			>;
			readonly requestState?: string;
	  };

/** What a tool call goes on with after the person answered. */
export interface ToolAnswers {
	readonly inputResponses: Readonly<Record<string, JsonObject>>;
	readonly requestState?: string;
}

/** Leaves the client's extension-result callback, which can only repeat the request or fail it. */
class TaskCreated extends Error {
	readonly task: Task;
	constructor(task: Task) {
		super("The tool started a task");
		this.task = task;
	}
}

class InputNeeded extends Error {
	readonly result: JsonObject;
	constructor(result: JsonObject) {
		super("The tool needs input");
		this.result = result;
	}
}

export async function callTool(
	connection: McpConnection,
	name: string,
	args: JsonObject,
	options: RequestOptions = {},
): Promise<ToolOutcome> {
	try {
		const result = await connection.run(options, ({ client }, limited) =>
			client.callTool(name, args, {
				...limited,
				onExtensionResult: async (result) => {
					if (result["resultType"] === "task")
						throw new TaskCreated(readTask(result));
					throw new Error(
						`The server answered with an unknown result type: ${String(result["resultType"])}`,
					);
				},
			}),
		);
		const { resultType: _complete, ...rest } = result as CallToolResult & {
			resultType?: unknown;
		};
		return { kind: "complete", result: rest };
	} catch (error) {
		if (error instanceof TaskCreated) return { kind: "task", task: error.task };
		throw error;
	}
}

/**
 * One round of a tool call for a host that keeps a question itself, over a restart too. The next round goes
 * out with the answers. Servers on earlier revisions ask while the call is open, through `answerInput`.
 */
export async function callToolRound(
	connection: McpConnection,
	name: string,
	args: JsonObject,
	answers: ToolAnswers | undefined,
	options: RequestOptions = {},
): Promise<ToolRound> {
	if (!connection.stateless) return callTool(connection, name, args, options);
	const round = () =>
		connection.run(options, async ({ client, tap }, limited) => {
			const answer = client.request<JsonObject>(
				"tools/call",
				{ name, arguments: args, ...answers },
				{
					...limited,
					onExtensionResult: async (result) => {
						if (result["resultType"] === "task")
							throw new TaskCreated(readTask(result));
						throw new InputNeeded(result);
					},
				},
			);
			tap.handOver();
			return answer;
		});
	try {
		const { resultType: _complete, ...result } = await round().catch(
			async (error: unknown) => {
				if (!(error instanceof McpError) || error.code !== HEADER_MISMATCH)
					throw error;
				await connection.listTools(options);
				return round();
			},
		);
		const { content } = result;
		return {
			kind: "complete",
			result: {
				...result,
				content: Array.isArray(content) ? content : [],
			} as CallToolResult,
		};
	} catch (error) {
		if (error instanceof TaskCreated) return { kind: "task", task: error.task };
		if (!(error instanceof InputNeeded)) throw error;
		const { inputRequests, requestState, resultType } = error.result;
		if (resultType !== HANDED_OVER)
			throw new Error(
				`The server answered with an unknown result type: ${String(resultType)}`,
			);
		return {
			kind: "input",
			requests: readInputRequests(inputRequests),
			...(typeof requestState === "string" ? { requestState } : {}),
		};
	}
}
