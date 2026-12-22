// Tools for the servers themselves: agents make, read and change them. Signing in stays with people.
import {
	agentTool,
	arr,
	type Context,
	type Ctx,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
	until,
	withAbortSignal,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type KindToolsDeclaration,
	MAKER_NOTE,
	makeAsAgents,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	McpAlias,
	McpServerId,
	McpServerKind,
	type McpStatus,
	McpTransportInput,
} from "../contract.ts";

const FIRST_CONNECT_MS = 10_000;
const TRANSPORT =
	'transport: {kind:"http",url} or {kind:"stdio",command,args,folder?}, a program Pi starts on This device (needs Work there). Never put a secret in it: a server that asks for a sign-in has status signIn, and a person signs in from its Settings.';

const connecting = ({ kind, ...status }: McpStatus) =>
	kind === "connecting" && "problem" in status && status.problem === null;

async function settled<T extends McpStatus>(
	status: Parameters<typeof until<T>>[0],
	ctx: Ctx<never> | Context,
): Promise<T> {
	try {
		return await until(
			status,
			(now) => !connecting(now),
			withAbortSignal(AbortSignal.timeout(FIRST_CONNECT_MS), ctx),
		);
	} catch {
		ctx.abortSignal?.throwIfAborted();
		return status.value;
	}
}

export const KIND_TOOLS: KindToolsDeclaration = {
	description:
		"MCP servers with tasks, events, skills and apps: make, read, configure and reconnect them.",
	instructions: `A server's tools are in the namespace \`mcp__<alias>\` once it is connected. Read its status with ${agentTool(McpServerKind.name, "config")}.`,
	tools: ({ here }) => [
		defineTool({
			name: "make",
			description: `Makes an MCP server in your session or a place (${WORKSPACE_FROM}; needs Admin there). name also names its tools until it has an alias. ${TRANSPORT} ${MAKER_NOTE}`,
			parameters: obj({
				workspace: opt(WorkspaceId),
				name: str({ min: 1, max: 200 }),
				transport: McpTransportInput,
			}),
			structuredOutputSchema: obj({ server: McpServerId }),
			execute: async ({ name, transport, workspace }, _api, context) =>
				answered({
					server: await chord(
						(ctx) =>
							makeAsAgents(
								here,
								workspace,
								McpServerKind,
								{ name, input: { transport } },
								ctx,
							),
						context,
					),
				}),
		}),
		defineTool({
			name: "config",
			description:
				"Reads an MCP server: status, last problem, alias, tools and skills. Waits a few seconds for one that is connecting for the first time.",
			parameters: obj({ server: McpServerId }),
			structuredOutputSchema: obj({
				name: str(),
				alias: str(),
				status: oneOf("connecting", "connected", "signIn", "failed"),
				problem: union([str(), nul()]),
				tools: arr(str()),
				skills: arr(str()),
			}),
			replay: "safe",
			execute: async ({ server }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await getThingWith(McpServerKind, server, "read", ctx);
						const status = await settled(ref.status, ctx);
						const problem = status.kind === "connected" ? null : status.problem;
						return {
							name: ref.name.value,
							alias: ref.alias.value,
							status: status.kind,
							problem: problem && (problem.details || problem.message.key),
							tools: ref.tools.value.map(({ name }) => name),
							skills: ref.skills.value.map(({ uri }) => uri),
						};
					}, context),
				),
		}),
		defineTool({
			name: "configure",
			description: `Changes an MCP server (Admin): transport (another address drops its sign-in, approved skills and subscriptions) and alias (\`""\` uses its name), each only when given. ${TRANSPORT}`,
			parameters: obj({
				server: McpServerId,
				transport: opt(McpTransportInput),
				alias: opt(McpAlias),
			}),
			structuredOutputSchema: obj({}),
			execute: async ({ alias, server, transport }, _api, context) => {
				await chord(async (ctx) => {
					const ref = await getThingWith(
						McpServerKind,
						server,
						"configure",
						ctx,
					);
					if (alias !== undefined) await ref.setAlias({ alias }, ctx);
					if (transport !== undefined)
						await ref.setTransport({ transport }, ctx);
				}, context);
				return answered({});
			},
		}),
		defineTool({
			name: "reconnect",
			description: "Connects an MCP server anew (Admin).",
			parameters: obj({ server: McpServerId }),
			structuredOutputSchema: obj({}),
			execute: async ({ server }, _api, context) => {
				await chord(
					async (ctx) =>
						(
							await getThingWith(McpServerKind, server, "configure", ctx)
						).reconnect(ctx),
					context,
				);
				return answered({});
			},
		}),
	],
};
