// Tools for the servers themselves: agents make, read and change them. Signing in stays with people.
import {
	agentTool,
	arr,
	described,
	type Context,
	type Ctx,
	invalid,
	isChordError,
	nul,
	obj,
	oneOf,
	opt,
	SessionRequestReceipt,
	str,
	ThingPlace,
	union,
	until,
	withAbortSignal,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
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
import type { RoamContext } from "../plugin.ts";
import { SignInRequest } from "../requests.ts";

const FIRST_CONNECT_MS = 10_000;
const TRANSPORT =
	'transport: {kind:"http",url} or {kind:"stdio",command,args,folder?}, a program Pi starts on This device (needs Work there). Never put a secret in it: a server that asks for a sign-in has status signIn, and a person signs in, or adds its key as a header or variable in its Settings.';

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
		"MCP servers with tasks, events, skills and apps: make, read, configure and reconnect them, and ask a person to sign in.",
	instructions: `Once a server is connected, its tools are listed under its alias. Read its status with ${agentTool(McpServerKind.name, "config")}. At status signIn, use ask_sign_in.`,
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
		defineTool({
			name: "ask-sign-in",
			description:
				"Asks the people of this session to sign in to an MCP server whose status is signIn. Returns at once; a notice comes when they are done. Then read the server's status again.",
			parameters: obj({
				server: McpServerId,
				why: described(str({ min: 1, max: 4000 }), "What you need it for"),
			}),
			structuredOutputSchema: SessionRequestReceipt,
			execute: async ({ server, why }, _api, context) => {
				const workspace = await chord(async (ctx) => {
					const ref = await getThingWith(McpServerKind, server, "read", ctx);
					const { kind } = await settled(ref.status, ctx);
					if (kind !== "signIn")
						throw invalid("args", `The server asks for no sign-in: ${kind}`);
					return reachedFrom(server, here.info.value.workspace, ctx);
				}, context);
				return answered(
					await raiseAsAgents(
						SignInRequest,
						{ input: { server, workspace }, why },
						context,
					),
				);
			},
		}),
	],
};

/** The session when the server is in or above it, else the server's own place. */
async function reachedFrom(
	server: McpServerId,
	session: WorkspaceId,
	ctx: RoamContext,
): Promise<WorkspaceId> {
	try {
		await ctx.get(McpServerKind.contract, {
			workspace: session,
			thing: server,
		});
		return session;
	} catch (error) {
		if (!isChordError(error) || error.code !== "forbidden") throw error;
		return (await ctx.get(ThingPlace, { thing: server })).workspace.value;
	}
}
