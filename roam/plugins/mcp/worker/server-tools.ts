// The servers' own tools. A call goes out in rounds: when the server asks something, the question goes to the
// person, the call waits with the conversation, and its next round takes the answers along.
import {
	forbidden,
	type JsonObject,
	type JsonValue,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	type CallToolResult,
	createMcpResultSchema,
	createMcpToolName,
	mcpServerSummary,
	normalizeMcpInputSchema,
	raiseAsAgents,
	RequestSettled,
	type ToolExecutionApi,
	type ToolNamespace,
} from "@earendil-works/pi-roam/v1/worker";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { McpCallRound, McpTool } from "../contract.ts";
import { QuestionRequest } from "../requests.ts";
import { isObject } from "../shared/protocol.ts";
import { answered, type Asking, asking } from "./questions.ts";
import { type HeldServer, useOf } from "./servers.ts";
import { finish } from "./call-result.ts";
import { runTask } from "./task-start.ts";

const MAX_SUMMARY_CHARS = 250;

/** What a waiting call keeps. `live` names a call an earlier-revision server holds open. */
type Waiting = {
	readonly asking: Asking;
	readonly requestState?: string;
	readonly live?: string;
};

export function namespaceOf(server: HeldServer): ToolNamespace {
	const { held, part, use } = server;
	const instructions = use.instructions.value;
	const summary = mcpServerSummary(undefined, instructions);
	const line =
		summary.length <= MAX_SUMMARY_CHARS
			? summary
			: `${summary.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
	const name = held.ref.name.value;
	return {
		name: `mcp__${part}`,
		description: `The MCP server "${name}"${line ? `: ${line}` : "."}`,
		...(instructions === "" ? {} : { instructions }),
	};
}

export function serverTools(servers: readonly HeldServer[]): CodeModeTool[] {
	const listed = servers.flatMap((server) => {
		const schemas = server.use.inputSchemas.value;
		return server.use.tools.value.flatMap((tool) => {
			const schema = schemas[tool.name];
			return isObject(schema)
				? [
						{
							server,
							tool,
							schema,
							plain: createMcpToolName(server.part, tool.name),
						},
					]
				: [];
		});
	});
	return listed.map(({ plain, schema, server, tool }) => ({
		...serverTool(server, tool, schema),
		// Names that meet all get a hash, whatever order the server lists them in.
		name:
			listed.filter((other) => other.plain === plain).length > 1
				? createMcpToolName(server.part, tool.name, () => true)
				: plain,
		namespace: namespaceOf(server),
	}));
}

function serverTool(
	server: HeldServer,
	tool: McpTool,
	schema: Record<string, unknown>,
): Omit<CodeModeTool, "name" | "namespace"> {
	const { held, part } = server;
	const output = server.use.outputSchemas.value[tool.name];
	return {
		thing: held.thing,
		description:
			tool.description.trim() ||
			tool.title ||
			`The tool ${tool.name} of ${part}.`,
		parameters: normalizeMcpInputSchema(schema),
		structuredOutputSchema: createMcpResultSchema(
			isObject(output) ? output : undefined,
		),
		execute: async (given, api, context) => {
			if (held.ref.state.value.kind === "loading")
				await until(
					held.ref.state,
					({ kind }) => kind !== "loading",
					context,
				).catch(() => context.abortSignal?.throwIfAborted());
			const use =
				held.ref.state.value.kind === "live" ? useOf(held) : undefined;
			if (!use) throw forbidden(`mcp: ${part} is no longer available here`);
			const args = given as JsonObject;
			const waiting = api.checkpoint as Waiting | undefined;
			let round: McpCallRound;
			if (waiting) {
				const next = await takeAnswer(waiting, api, part, tool.name, context);
				if (next.open.length > 0)
					return askNext(
						{ ...waiting, asking: next },
						part,
						tool.name,
						context,
					);
				const inputResponses = { ...next.answers };
				round = waiting.live
					? await use.answerLive(
							{ call: waiting.live, inputResponses },
							context,
						)
					: await use.call(
							{
								tool: tool.name,
								arguments: args,
								answers: {
									inputResponses,
									...(waiting.requestState === undefined
										? {}
										: { requestState: waiting.requestState }),
								},
							},
							context,
						);
			} else
				round = await use.call({ tool: tool.name, arguments: args }, context);

			switch (round.kind) {
				case "input":
				case "live": {
					const state = asking(round.requests);
					const keep: Waiting = {
						asking: state,
						...(round.kind === "live" ? { live: round.call } : {}),
						...(round.kind === "input" && round.requestState !== undefined
							? { requestState: round.requestState }
							: {}),
					};
					// Nothing for the person in it: the next round goes out at once.
					if (state.open.length === 0)
						return {
							kind: "sleep",
							until: api.now(),
							checkpoint: keep as unknown as JsonValue,
						};
					return askNext(keep, part, tool.name, context);
				}
				case "complete":
					return finish(
						server,
						tool,
						args,
						round.result as CallToolResult,
						api,
						context,
					);
				case "task":
					return runTask(server, tool, args, round.task, api, context);
			}
		},
	};
}

async function takeAnswer(
	{ asking: state }: Waiting,
	api: ToolExecutionApi,
	server: string,
	tool: string,
	context: Context,
): Promise<Asking> {
	if (!state.request) return state;
	const settled = await api.readSignal(RequestSettled, state.request, context);
	if (settled?.kind !== "value") return state;
	return answered(
		state,
		{ server, tool, params: state.open[0]?.params ?? {} },
		settled.value,
	);
}

async function askNext(
	waiting: Waiting,
	server: string,
	tool: string,
	context: Context,
) {
	const { asking: state } = waiting;
	const request =
		state.request ??
		(
			await raiseAsAgents(
				QuestionRequest,
				{
					input: { server, tool, params: state.open[0]?.params ?? {} },
					why: "",
				},
				context,
			)
		).request;
	const keep: Waiting = { ...waiting, asking: { ...state, request } };
	return {
		kind: "sleep" as const,
		signals: [RequestSettled.key(request)],
		checkpoint: keep as unknown as JsonValue,
	};
}
