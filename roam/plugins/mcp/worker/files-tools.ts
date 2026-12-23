// Tools for which mcp.json files are used. Changing that takes Admin: it changes what programs start.
import {
	agentTool,
	obj,
	opt,
	withTicks,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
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
import {
	McpFilesId,
	McpFilesKind,
	McpFilesSwitches,
	SomeSwitches,
} from "../files-kind.ts";

const FROM = `files from ${agentTool(Workspace.name, "things")} or a make's answer`;
const SWITCHES =
	"Switches: machineFile (~/.config/pi/mcp.json on the machine), projectFile (.pi/mcp.json in the working folder: its programs start as soon as a session works there).";

export const FILES_TOOLS: KindToolsDeclaration = {
	description:
		"mcp.json: whether the servers of the machine's and the project's file are used.",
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
	],
};
