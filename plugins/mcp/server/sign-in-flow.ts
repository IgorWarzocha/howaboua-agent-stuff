// Signing in to a server in the browser. A server is only signed in to at the address it had at the start.
import {
	McpSignInCancelledError,
	OAuthError,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	isLoopback,
	type JsonValue,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type CredentialFlow,
	OAUTH_CALLBACK_PATH,
	type OAuthReturnHandler,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	machineFetch,
	type MachineKeep,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import type { McpServerId } from "../contract.ts";
import type { McpFilesId } from "../files-kind.ts";
import { messages } from "../messages.ts";
import {
	MCP_FILES_FLOW,
	MCP_FLOW,
	OAUTH,
	OAUTH_LOOPBACK,
	OAUTH_OWN_APP,
} from "../sign-in-methods.ts";
import { signIn } from "./browser-sign-in.ts";
import { type Credential, keptApp } from "./credential.ts";
import { McpFilesStore } from "./files-store.ts";
import { McpLink } from "./link-contract.ts";
import { askForOwnApp, type OwnApp, ownAppSettings } from "./own-app.ts";
import { Refusal } from "./refusal.ts";
import { McpStore } from "./store.ts";

/** What a sign-in is for: found when it starts, so a change meanwhile can't redirect it. */
interface Target {
	/** The connection that knows what the server asked for. */
	readonly link: string;
	readonly url: string;
	/** What its requests go out with; the machine's own unless given. */
	readonly fetch?: typeof globalThis.fetch;
	/** The Secrets token of the sign-in it has now. */
	readonly token: string | undefined;
	/** Named in the result, for whoever keeps it. */
	readonly key?: string;
}

/** For servers people make. */
export const mcpSignInFlow = (
	returns: () => OAuthReturnHandler | undefined,
): CredentialFlow =>
	signInFlow(MCP_FLOW, returns, async ({ thing }, ctx) => {
		// Only this plugin's kind starts the flow, for its own thing.
		const server = thing as McpServerId;
		const stored = await (await ctx.get(McpStore, {})).servers.get(server, ctx);
		if (stored?.transport?.kind !== "http")
			throw new Refusal("Only a server with a web address signs in.");
		return {
			link: server,
			url: stored.transport.url,
			token: stored.token || undefined,
		};
	});

/** For servers of mcp.json files where a session works. */
export const fileSignInFlow = (
	returns: () => OAuthReturnHandler | undefined,
	machines: () => MachineKeep,
): CredentialFlow =>
	signInFlow(MCP_FILES_FLOW, returns, async ({ target, thing }, ctx) => {
		// Only the mcp.json kind starts the flow, with a link it checked.
		const link = target as string;
		const store = await ctx.get(McpFilesStore, {});
		const server = store.links.value[link];
		if (!server?.url)
			throw new Refusal("The mcp.json file no longer has this server.");
		const { key, machine, session, url } = server;
		return {
			link,
			key,
			url,
			token: (await store.files.get(thing as McpFilesId, ctx))?.signIns[key],
			fetch: machineFetch(
				await ctx.get(Things, {}),
				machines,
				// A session's workspace has the session's id.
				session as string as WorkspaceId,
				machine,
			) as typeof globalThis.fetch,
		};
	});

const takesOnlyRegisteredApps = (failure: unknown) =>
	failure instanceof Error &&
	failure.message.includes("not support dynamic client registration");

type RunArgs = Parameters<CredentialFlow["run"]>;

function signInFlow(
	flow: CredentialFlow["flow"],
	returns: () => OAuthReturnHandler | undefined,
	targetOf: (args: RunArgs[1], ctx: RunArgs[2]) => Promise<Target>,
): CredentialFlow {
	return {
		flow,
		failures: "own",
		methods: [
			{
				method: OAUTH,
				label: messages.message("signInBrowser"),
				browser: true,
			},
			{
				method: OAUTH_LOOPBACK,
				label: messages.message("signInLoopback"),
				browser: true,
			},
			{
				method: OAUTH_OWN_APP,
				label: messages.message("signInOwnApp"),
				browser: true,
			},
		],
		run: async (interaction, args, ctx) => {
			const { browserOrigin, method, thing } = args;
			if (thing === null) throw new Refusal("Sign in from the settings.");
			const { fetch, key, link, token, url } = await targetOf(args, ctx);
			const address = new URL(url);
			if (address.protocol !== "https:" && !isLoopback(address))
				throw new Refusal(
					"Signing in needs the server's address to start with https://.",
				);
			const { error, resourceMetadataUrl, scope } = await (
				await ctx.get(McpLink, { server: link })
			).challenge(ctx);
			const attempt = async (app: OwnApp | undefined) => {
				const settings = ownAppSettings(url, app);
				const state = await signIn(
					{ serverUrl: url, settings, ...(fetch ? { fetch } : {}) },
					{
						...(error ? { error } : {}),
						// Settings that name scopes ask for those alone.
						...(scope && !settings.scope ? { scope } : {}),
						...(resourceMetadataUrl
							? { resourceMetadataUrl: new URL(resourceMetadataUrl) }
							: {}),
					},
					interaction,
					// An app of one's own only knows the address registered with it.
					app ? undefined : secureReturn,
					returns,
				);
				const credential: Credential = {
					url: key ?? url,
					state,
					...(app ? { app } : {}),
				};
				return credential as unknown as JsonValue;
			};
			const secureReturn =
				method === OAUTH && browserOrigin?.startsWith("https://") === true
					? new URL(OAUTH_CALLBACK_PATH, browserOrigin).href
					: undefined;
			try {
				if (method === OAUTH_OWN_APP)
					return await attempt(await askForOwnApp(url, interaction));
				// An app given once is used again until somebody signs out.
				const app = token
					? await keptApp(await ctx.get(Secrets, {}), thing, token, ctx)
					: undefined;
				try {
					return await attempt(app);
				} catch (failure) {
					if (!takesOnlyRegisteredApps(failure)) throw failure;
					return await attempt(await askForOwnApp(url, interaction));
				}
			} catch (failure) {
				if (
					failure instanceof McpSignInCancelledError ||
					failure instanceof Refusal
				)
					throw failure;
				if ((failure as NodeJS.ErrnoException).code === "EADDRINUSE")
					throw new Refusal(
						"Another sign-in is still waiting. Finish or cancel it, then try again.",
					);
				throw new Error(
					failure instanceof OAuthError
						? `Signing in to the server failed (${failure.code}).`
						: secureReturn
							? "Pi couldn't finish signing in. You can try again using a local return address."
							: "Pi couldn't finish signing in. A pasted address must be the whole address your browser ended on.",
				);
			}
		},
	};
}
