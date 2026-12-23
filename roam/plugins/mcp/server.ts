import { contribute, defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import {
	callerOf,
	ConfigFiles,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	CredentialFlows,
	CredentialSignIns,
	OAuthReturnReceiver,
} from "@earendil-works/pi-roam/v1/server/auth";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { McpServerKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { mcpPlugin } from "./plugin.ts";
import { QuestionRequest, SignInRequest, SkillRequest } from "./requests.ts";
import { serveAppFrames, signedFrame } from "./server/app-frames.ts";
import { McpLink } from "./server/link-contract.ts";
import { keepSubscribed } from "./server/keep-subscribed.ts";
import { serveLink } from "./server/link.ts";
import { McpFile } from "./server/mcp-json.ts";
import { keepMcpJson } from "./server/mcp-json-keeper.ts";
import { placed } from "./server/placement.ts";
import { McpPrepared, runsOf } from "./server/runs.ts";
import { agentCalls, appCalls } from "./server/link-sides.ts";
import { McpFilesStore, serveFilesStore } from "./server/files-store.ts";
import { personOf, serveFiles } from "./server/files-server.ts";
import { servePrograms } from "./server/program-relay.ts";
import { serveSessionFiles } from "./server/session-server.ts";
import { fileSignInFlow, mcpSignInFlow } from "./server/sign-in-flow.ts";
import { dropSignIn, keepSignIn, removeRetired } from "./server/sign-in.ts";
import { McpStore, serveStore } from "./server/store.ts";
import { MCP_FLOW } from "./sign-in-methods.ts";

export default defineFacet((host, facet) => {
	serveRequestTypes(facet, [QuestionRequest, SignInRequest, SkillRequest]);
	facet.contribute(ConfigFiles, [McpFile]);
	serveStore(host);
	keepMcpJson(host);
	serveFilesStore(host);
	serveFiles(host);
	servePrograms(host);
	serveSessionFiles(host);
	serveLink(host);
	keepSubscribed(host);
	serveAppFrames(host);
	contribute(host, mcpPlugin.id("sign-in"), (self) => {
		const receiver = self.registry(OAuthReturnReceiver);
		const machines = self.registry(MachineConnections);
		self.contribute(CredentialFlows, [
			mcpSignInFlow(() => receiver.value),
			fileSignInFlow(
				() => receiver.value,
				() => machines.value,
			),
		]);
	});
	facet.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(McpStore, {})).removeSession({ session }, ctx);
		await (
			await ctx.get(McpFilesStore, {})
		).setLinks({ session, links: {}, keep: [] }, ctx);
	});
	thingServer(host, McpServerKind, {
		policy: {
			restrict: {
				runs: {
					prepared: McpPrepared,
					prepare: async ({ transport }, { by, workspace }, ctx) => ({
						transport: await placed(transport, workspace, callerOf(by), ctx),
					}),
					runsOf: ({ transport }) => runsOf(transport),
					recover: async (server, ctx) => {
						await (await ctx.get(McpStore, {})).recover({ server }, ctx);
					},
				},
			},
		},
		implement: ({ caller, self, thing: server, workspace }) => {
			const store = self.get(McpStore, {});
			const link = self.get(McpLink, { server });
			const things = self.get(Things, {});
			const stored = store.servers.at(server);
			return {
				transport: () => self.derive([stored], ([value]) => value.transport),
				alias: () => self.derive([stored], ([value]) => value.alias),
				signedIn: () => self.derive([stored], ([value]) => value.token !== ""),
				status: () => link.status,
				instructions: () => link.instructions,
				tools: () => link.tools,
				inputSchemas: () => link.inputSchemas,
				outputSchemas: () => link.outputSchemas,
				offers: () => link.offers,
				skills: () => link.skills,
				appNotes: () => link.appNotes,
				setTransport: async ({ transport }, ctx) => {
					const kept = await things.keptOf({ thing: server }, ctx);
					if (kept !== null)
						throw invalid("args", `mcp: the address is set in ${kept.file}`, {
							message: messages.message("keptField", kept.file),
						});
					await store.setTransport(
						{
							server,
							transport: await placed(transport, workspace, caller, ctx),
						},
						ctx,
					);
					await removeRetired(server, ctx);
					return null;
				},
				setAlias: async ({ alias }, ctx) => {
					await store.setAlias({ server, alias }, ctx);
					return null;
				},
				reconnect: (ctx) => link.reconnect(ctx),
				startSignIn: async ({ method }, ctx) => {
					const sign = await ctx.get(CredentialSignIns, {
						person: personOf(caller),
					});
					const { admittedOrigin } = ctx;
					return sign.start(
						{
							flow: MCP_FLOW,
							method,
							thing: server,
							...(admittedOrigin === undefined
								? {}
								: { browserOrigin: admittedOrigin }),
						},
						ctx,
					);
				},
				signIn: async ({ attempt }, ctx) => {
					await keepSignIn(server, personOf(caller), attempt, ctx);
					return null;
				},
				signOut: async (_args, ctx) => {
					await dropSignIn(server, ctx);
					return null;
				},
				...agentCalls(link),
				...appCalls(link),
				openApp: async (args, ctx) => {
					const app = await link.openApp(args, ctx);
					return { ...app, url: await signedFrame(app.url, ctx) };
				},
			};
		},
		making: async ({ prepared, thing: server }, ctx) => {
			if (!prepared) throw new Error("mcp: a server is made without its place");
			const store = await ctx.get(McpStore, {});
			await store.make({ server, transport: prepared.transport }, ctx);
		},
		deleted: async (server, ctx) => {
			await (await ctx.get(McpStore, {})).clear({ server }, ctx);
		},
	});
});
