// Tools for which mcp.json files are used, their live status, and HTTP server sign-in requests.
import {
	agentTool,
	arr,
	bool,
	type Context,
	type Ctx,
	described,
	FolderPath,
	invalid,
	isChordError,
	nul,
	obj,
	oneOf,
	opt,
	type SessionId,
	SessionRequestReceipt,
	str,
	ThingPlace,
	union,
	until,
	withAbortSignal,
	withTicks,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { chord, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	inEffectAt,
	type KindToolsDeclaration,
	MAKER_NOTE,
	makeAsAgents,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { McpStatus } from "../contract.ts";
import {
	McpFilesId,
	McpFilesKind,
	McpFilesSwitches,
	SomeSwitches,
} from "../files-kind.ts";
import type { RoamContext } from "../plugin.ts";
import { FileSignInRequest } from "../requests.ts";
import { McpSessionStatus } from "../session-files.ts";
import type { FileServers } from "./file-servers.ts";

const FIRST_CONNECT_MS = 10_000;
const FROM = `files from ${agentTool(Workspace.name, "things")} or a make's answer`;
const SWITCHES =
	"Switches: machineFile (~/.config/pi/mcp.json on the machine), projectFile (.pi/mcp.json in the working folder: its programs start as soon as a session works there).";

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

const FilesStatusOutput = obj({
	files: union([McpFilesId, nul()]),
	places: arr(
		obj({
			machine: MachineId,
			folder: FolderPath,
			files: arr(
				obj({
					source: oneOf("machine", "project"),
					path: str(),
					off: bool(),
				}),
			),
			problems: arr(
				obj({
					path: str(),
					server: union([str(), nul()]),
					reason: str(),
				}),
			),
		}),
	),
	servers: arr(
		obj({
			name: str(),
			url: str(),
			link: union([str(), nul()]),
			shadowed: bool(),
			status: oneOf("connecting", "connected", "signIn", "failed", "shadowed"),
			problem: union([str(), nul()]),
			tools: arr(str()),
		}),
	),
});

export function filesTools(
	fileServers: FileServers,
	getSession: () => SessionId | undefined,
): KindToolsDeclaration {
	return {
		description:
			"mcp.json: whether the servers of the machine's and the project's file are used, their status, and HTTP sign-in requests.",
		tools: ({ here }) => [
			defineTool({
				name: "make",
				description: `Makes mcp.json switches in your session or a place (${WORKSPACE_FROM}; needs Admin there), starting from those in effect. A place has one: configure it if it is there. ${SWITCHES} ${MAKER_NOTE}`,
				parameters: obj({
					workspace: opt(WorkspaceId),
					switches: opt(SomeSwitches),
				}),
				structuredOutputSchema: obj({ files: McpFilesId }),
				execute: async ({ switches, workspace }, _api, context) =>
					answered({
						files: await chord(async (ctx) => {
							const now = withTicks(
								await inEffectAt(here, workspace, McpFilesKind, ctx),
								"read",
							);
							const input = {
								...(now
									? {
											machineFile: now.machineFile.value,
											projectFile: now.projectFile.value,
										}
									: {}),
								...switches,
							};
							return makeAsAgents(
								here,
								workspace,
								McpFilesKind,
								{ name: "mcp.json", input },
								ctx,
							);
						}, context),
					}),
			}),
			defineTool({
				name: "config",
				description: `Reads mcp.json switches (${FROM}). ${SWITCHES}`,
				parameters: obj({ files: McpFilesId }),
				structuredOutputSchema: McpFilesSwitches,
				replay: "safe",
				execute: async ({ files }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const read = await getThingWith(McpFilesKind, files, "read", ctx);
							return {
								machineFile: read.machineFile.value,
								projectFile: read.projectFile.value,
							};
						}, context),
					),
			}),
			defineTool({
				name: "configure",
				description: `Sets mcp.json switches (${FROM}; Admin). Others stay. ${SWITCHES}`,
				parameters: obj({ files: McpFilesId, switches: SomeSwitches }),
				structuredOutputSchema: obj({}),
				execute: async ({ files, switches }, _api, context) => {
					await chord(
						async (ctx) =>
							(await getThingWith(McpFilesKind, files, "edit", ctx)).set(
								switches,
								ctx,
							),
						context,
					);
					return answered({});
				},
			}),
			defineTool({
				name: "status",
				description:
					"Reads active mcp.json files, parse problems, and non-secret live status and tools for each discovered server in this session.",
				parameters: obj({}),
				structuredOutputSchema: FilesStatusOutput,
				replay: "safe",
				execute: async (_args, _api, context) => {
					const session =
						getSession() ?? (here.info.value.workspace as string as SessionId);
					const sessionStatus = await chord(
						async (ctx) =>
							(await ctx.get(McpSessionStatus, { session })).status.value,
						context,
					);
					if (sessionStatus === null) {
						return answered({ files: null, places: [], servers: [] });
					}
					const liveByLink = new Map(
						fileServers
							.servers()
							.flatMap((entry) =>
								"link" in entry.ref
									? ([[entry.ref.link, entry.use]] as const)
									: [],
							),
					);
					const places = sessionStatus.places.map((place) => ({
						machine: place.machine,
						folder: place.folder,
						files: place.files.map(({ source, path, off }) => ({
							source,
							path,
							off,
						})),
						problems: place.files.flatMap((file) =>
							file.problems.map(({ server, reason }) => ({
								path: file.path,
								server,
								reason,
							})),
						),
					}));
					const servers = sessionStatus.places.flatMap((place) =>
						place.servers.map((server) => {
							if (server.link === null) {
								return {
									name: server.name,
									url: server.url,
									link: null,
									shadowed: true,
									status: "shadowed" as const,
									problem: null,
									tools: [],
								};
							}
							const live = liveByLink.get(server.link);
							const status = live?.status.value;
							const problem =
								status && status.kind !== "connected" ? status.problem : null;
							return {
								name: server.name,
								url: server.url,
								link: server.link,
								shadowed: false,
								status: status?.kind ?? ("connecting" as const),
								problem: problem && (problem.details || problem.message.key),
								tools: live ? live.tools.value.map(({ name }) => name) : [],
							};
						}),
					);
					return answered({
						files: sessionStatus.files,
						places,
						servers,
					});
				},
			}),
			defineTool({
				name: "ask-sign-in",
				description:
					"Asks the people of this session to sign in to an HTTP server from mcp.json whose status is signIn. Pass link or name from status.",
				parameters: obj({
					link: opt(str({ min: 1, max: 200 })),
					name: opt(str({ min: 1, max: 200 })),
					why: described(str({ min: 1, max: 4000 }), "What you need it for"),
				}),
				structuredOutputSchema: SessionRequestReceipt,
				execute: async ({ link, name, why }, _api, context) => {
					if (!link && !name) {
						throw invalid(
							"args",
							"Pass link or name from howaboua__mcp__files__status",
						);
					}
					const session =
						getSession() ?? (here.info.value.workspace as string as SessionId);
					const resolved = await chord(async (ctx) => {
						const sessionStatus = (await ctx.get(McpSessionStatus, { session }))
							.status.value;
						if (!sessionStatus || !sessionStatus.files) {
							throw invalid("args", "No active mcp.json in this session");
						}
						const matches = sessionStatus.places
							.flatMap((place) => place.servers)
							.filter(
								(server) =>
									(link === undefined || server.link === link) &&
									(name === undefined || server.name === name),
							);
						if (matches.length === 0) {
							throw invalid(
								"args",
								"No matching mcp.json server found in this session",
							);
						}
						if (matches.length > 1) {
							throw invalid(
								"args",
								"Multiple mcp.json servers match; pass link from status",
							);
						}
						const match = matches[0];
						if (!match) {
							throw invalid("args", "No matching mcp.json server found");
						}
						if (match.link === null) {
							throw invalid(
								"args",
								"Server is shadowed by an MCP server in Settings; use howaboua__mcp__server__ask_sign_in instead",
							);
						}
						if (!match.url) {
							throw invalid(
								"args",
								"Only HTTP mcp.json servers support sign-in",
							);
						}
						const live = fileServers
							.servers()
							.find(
								(entry) => "link" in entry.ref && entry.ref.link === match.link,
							);
						if (!live) {
							throw invalid("args", "mcp.json server is not active right now");
						}
						const current = await settled(live.use.status, ctx);
						if (current.kind !== "signIn") {
							throw invalid(
								"args",
								`The server asks for no sign-in: ${current.kind}`,
							);
						}
						const workspace = await reachedFilesFrom(
							sessionStatus.files,
							here.info.value.workspace,
							ctx,
						);
						return {
							files: sessionStatus.files,
							workspace,
							session,
							link: match.link,
							key: match.key,
							name: match.name,
						};
					}, context);
					return answered(
						await raiseAsAgents(
							FileSignInRequest,
							{ input: resolved, why },
							context,
						),
					);
				},
			}),
		],
	};
}

/** The session when the mcp.json thing is in or above it, else the thing's own place. */
async function reachedFilesFrom(
	files: McpFilesId,
	session: WorkspaceId,
	ctx: RoamContext,
): Promise<WorkspaceId> {
	try {
		await ctx.get(McpFilesKind.contract, {
			workspace: session,
			thing: files,
		});
		return session;
	} catch (error) {
		if (!isChordError(error) || error.code !== "forbidden") throw error;
		return (await ctx.get(ThingPlace, { thing: files })).workspace.value;
	}
}
