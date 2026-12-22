import {
	type Caller,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type MachineId,
	ThisDevice,
} from "@earendil-works/pi-roam/v1/environments";
import {
	callerOf,
	OneThing,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	CredentialFlows,
	CredentialSignIns,
	OAuthReturnReceiver,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	machineAnswer,
	machineAvailable,
	placedLocation,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	McpServerKind,
	type McpTransport,
	type McpTransportInput,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { mcpPlugin, type RoamContext } from "./plugin.ts";
import { QuestionRequest, SkillRequest } from "./requests.ts";
import { serveAppFrames, signedFrame } from "./server/app-frames.ts";
import { McpLink } from "./server/link-contract.ts";
import { keepSubscribed } from "./server/keep-subscribed.ts";
import { serveLink } from "./server/link.ts";
import { mcpSignInFlow } from "./server/sign-in-flow.ts";
import { dropSignIn, keepSignIn, removeRetired } from "./server/sign-in.ts";
import { McpStore, serveStore } from "./server/store.ts";
import { MCP_FLOW } from "./sign-in-methods.ts";

/** A program runs on This device: only for whoever may use it there, in a folder that exists. */
async function placed(
	transport: McpTransportInput,
	workspace: WorkspaceId,
	caller: Caller,
	ctx: RoamContext,
): Promise<McpTransport> {
	if (transport.kind === "http") {
		if (URL.canParse(transport.url)) return transport;
		throw invalid("args", "mcp: not a web address", {
			message: messages.message("missingUrl"),
		});
	}
	const refused = () =>
		forbidden("mcp: the caller may not run programs on This device here", {
			message: messages.message("stdioNeedsDevice"),
		});
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing
		.value;
	if (caller.kind !== "server") {
		const answer =
			device === ""
				? undefined
				: await machineAnswer(
						await ctx.get(Things, {}),
						workspace,
						device,
						caller,
						ctx,
					);
		if (!machineAvailable(caller, answer)) throw refused();
	}
	const { folder, ...program } = transport;
	if (folder === undefined) return program;
	if (device === "") throw refused();
	const at = await placedLocation(
		workspace,
		{ machine: device as MachineId, folder },
		ctx,
		ctx,
	);
	return { ...program, folder: at.folder };
}

function personOf(caller: Caller) {
	if (caller.kind !== "person")
		throw forbidden("mcp: only a person signs in to a server");
	return caller.person;
}

export default defineFacet((host, facet) => {
	serveRequestTypes(facet, [QuestionRequest, SkillRequest]);
	serveStore(host);
	serveLink(host);
	keepSubscribed(host);
	serveAppFrames(host);
	contribute(host, mcpPlugin.id("sign-in"), (self) => {
		const receiver = self.registry(OAuthReturnReceiver);
		self.contribute(CredentialFlows, [mcpSignInFlow(() => receiver.value)]);
	});
	facet.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(McpStore, {})).removeSession({ session }, ctx);
	});
	thingServer(host, McpServerKind, {
		implement: ({ caller, self, thing: server, workspace }) => {
			const store = self.get(McpStore, {});
			const link = self.get(McpLink, { server });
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
				call: (args, ctx) => link.call(args, ctx),
				answerLive: (args, ctx) => link.answerLive(args, ctx),
				getTask: (args, ctx) => link.getTask(args, ctx),
				updateTask: (args, ctx) => link.updateTask(args, ctx),
				cancelTask: (args, ctx) => link.cancelTask(args, ctx),
				listResources: (args, ctx) => link.listResources(args, ctx),
				readResource: (args, ctx) => link.readResource(args, ctx),
				getSkill: (args, ctx) => link.getSkill(args, ctx),
				approveSkill: (args, ctx) => link.approveSkill(args, ctx),
				readSkillFile: (args, ctx) => link.readSkillFile(args, ctx),
				listEvents: (args, ctx) => link.listEvents(args, ctx),
				subscribe: (args, ctx) => link.subscribe(args, ctx),
				unsubscribe: (args, ctx) => link.unsubscribe(args, ctx),
				subscriptions: (args, ctx) => link.subscriptions(args, ctx),
				takeAppNotes: (args, ctx) => link.takeAppNotes(args, ctx),
				openApp: async (args, ctx) => {
					const app = await link.openApp(args, ctx);
					return { ...app, url: await signedFrame(app.url, ctx) };
				},
				callFromApp: (args, ctx) => link.callFromApp(args, ctx),
				noteFromApp: (args, ctx) => link.noteFromApp(args, ctx),
			};
		},
		making: async ({ by, input, thing: server, workspace }, ctx) => {
			await (
				await ctx.get(McpStore, {})
			).setTransport(
				{
					server,
					transport: await placed(
						input.transport,
						workspace,
						callerOf(by),
						ctx,
					),
				},
				ctx,
			);
		},
		deleted: async (server, ctx) => {
			await (await ctx.get(McpStore, {})).clear({ server }, ctx);
		},
	});
});
