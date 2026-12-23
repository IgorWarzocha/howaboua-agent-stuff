// Signing in to a server in the browser. A server is only signed in to at the address it had at the start.
import {
	completeMcpSignIn,
	listenForLoopbackSignIn,
	type McpOAuthServerStore,
	type McpOAuthState,
	McpSignInCancelledError,
	type OAuthChallenge,
	OAuthError,
	startMcpSignIn,
	Things,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-roam/v1/server";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	isLoopback,
	type JsonValue,
	withAbortSignal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type CredentialFlow,
	type CredentialInteraction,
	OAUTH_CALLBACK_PATH,
	type OAuthReturnHandler,
	returnPageHtml,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	machineFetch,
	type MachineKeep,
} from "@earendil-works/pi-roam/v1/server/environments";
import type { McpServerId } from "../contract.ts";
import { messages } from "../messages.ts";
import {
	MCP_FILES_FLOW,
	MCP_FLOW,
	OAUTH,
	OAUTH_LOOPBACK,
} from "../sign-in-methods.ts";
import { type Credential, PI_CLIENT } from "./credential.ts";
import { McpFilesStore } from "./files-store.ts";
import { McpLink } from "./link-contract.ts";
import { McpStore } from "./store.ts";

/** Words for the person. Everything else that fails is told in general terms: servers may echo secrets. */
class Refusal extends Error {}

const RETURN_TO_PI =
	"After signing in, switch back to Pi. If the return page doesn't open, copy its address.";
const RETURN_TO_LOCAL =
	"Sign in on the server's page. If your browser then shows a page that can't be opened, copy that page's address.";
const PASTE = "Paste the address your browser ended on.";

/** What a sign-in is for: found when it starts, so a change meanwhile can't redirect it. */
interface Target {
	/** The connection that knows what the server asked for. */
	readonly link: string;
	readonly url: string;
	/** What its requests go out with; the machine's own unless given. */
	readonly fetch?: typeof globalThis.fetch;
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
		return { link: server, url: stored.transport.url };
	});

/** For servers of mcp.json files where a session works. */
export const fileSignInFlow = (
	returns: () => OAuthReturnHandler | undefined,
	machines: () => MachineKeep,
): CredentialFlow =>
	signInFlow(MCP_FILES_FLOW, returns, async ({ target }, ctx) => {
		// Only the mcp.json kind starts the flow, with a link it checked.
		const link = target as string;
		const { value } = (await ctx.get(McpFilesStore, {})).links;
		const server = value[link];
		if (!server?.url)
			throw new Refusal("The mcp.json file no longer has this server.");
		const { key, machine, session, url } = server;
		return {
			link,
			key,
			url,
			fetch: machineFetch(
				await ctx.get(Things, {}),
				machines,
				// A session's workspace has the session's id.
				session as string as WorkspaceId,
				machine,
			) as typeof globalThis.fetch,
		};
	});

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
		],
		run: async (interaction, args, ctx) => {
			const { browserOrigin, method, thing } = args;
			if (thing === null) throw new Refusal("Sign in from the settings.");
			const { fetch, key, link, url } = await targetOf(args, ctx);
			const address = new URL(url);
			if (address.protocol !== "https:" && !isLoopback(address))
				throw new Refusal(
					"Signing in needs the server's address to start with https://.",
				);
			const { error, resourceMetadataUrl, scope } = await (
				await ctx.get(McpLink, { server: link })
			).challenge(ctx);
			const secureReturn =
				method === OAUTH && browserOrigin?.startsWith("https://") === true
					? new URL(OAUTH_CALLBACK_PATH, browserOrigin).href
					: undefined;
			try {
				const state = await signIn(
					{ serverUrl: url, ...(fetch ? { fetch } : {}) },
					{
						...(error ? { error } : {}),
						...(scope ? { scope } : {}),
						...(resourceMetadataUrl
							? { resourceMetadataUrl: new URL(resourceMetadataUrl) }
							: {}),
					},
					interaction,
					secureReturn,
					returns,
				);
				const credential: Credential = { url: key ?? url, state };
				return credential as unknown as JsonValue;
			} catch (failure) {
				if (
					failure instanceof McpSignInCancelledError ||
					failure instanceof Refusal
				)
					throw failure;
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

async function signIn(
	server: { serverUrl: string; fetch?: typeof globalThis.fetch },
	challenge: OAuthChallenge,
	interaction: CredentialInteraction,
	secureReturn: string | undefined,
	returns: () => OAuthReturnHandler | undefined,
): Promise<McpOAuthState> {
	let state: McpOAuthState | undefined;
	const store: McpOAuthServerStore = {
		load: () => (state ? structuredClone(state) : undefined),
		save: (next) => {
			state = structuredClone(next);
		},
		withRefreshLock: (run) => run(),
	};
	const client = { ...server, store, settings: {}, ...PI_CLIENT };
	const { signal } = interaction;
	const local = secureReturn
		? undefined
		: await listenForLoopbackSignIn({
				...client,
				renderPage: (page) => returnPageHtml(page.ok ? "received" : "failed"),
			});
	try {
		const options = {
			...client,
			challenge,
			redirectUrl: secureReturn ?? local?.redirectUrl ?? "",
			signal,
		};
		const start = await startMcpSignIn(options);
		if (start.kind === "redirect") {
			const announce = () =>
				interaction.notify({
					type: "auth_url",
					url: start.authorizationUrl,
					instructions: secureReturn ? RETURN_TO_PI : RETURN_TO_LOCAL,
				});
			const prompt = (until: AbortSignal) =>
				interaction.prompt({
					type: "manual_code",
					message: PASTE,
					placeholder: start.redirectUrl,
					signal: until,
				});
			let response;
			if (local) {
				announce();
				response = await waitForLoopbackSignIn({
					callback: local.callback,
					authorization: start,
					promptForRedirectUrl: prompt,
					signal,
				});
			} else
				response = await waitForReturn(
					returns(),
					start,
					signal,
					announce,
					prompt,
				);
			interaction.notify({
				type: "progress",
				message: "Finishing signing in…",
			});
			await completeMcpSignIn({ ...options, authorization: start, response });
		}
	} finally {
		await local?.callback.close();
	}
	if (state?.tokens === undefined)
		throw new Refusal("The server gave Pi no tokens.");
	return state;
}

/** Pi's own return page, or the pasted address: whichever comes first. */
async function waitForReturn(
	returns: OAuthReturnHandler | undefined,
	authorization: { readonly state: string; readonly redirectUrl: string },
	signal: AbortSignal,
	announce: () => void,
	prompt: (signal: AbortSignal) => Promise<string>,
) {
	if (!returns)
		throw new Refusal(
			"Pi's return page is unavailable. Try a local return address.",
		);
	const browser = returns.expect(authorization, signal);
	const answered = new AbortController();
	try {
		announce();
		const pasted = prompt(AbortSignal.any([signal, answered.signal])).then(
			(text) => {
				if (!text.trim()) throw new McpSignInCancelledError();
				const url = URL.parse(text.trim());
				if (
					url === null ||
					url.searchParams.get("state") !== authorization.state ||
					returns.receive({
						origin: url.origin,
						path: url.pathname,
						query: url.searchParams,
					}) === "invalid"
				)
					throw new Refusal(
						"Paste the whole return address your browser ended on this time.",
					);
				return browser.response;
			},
		);
		const response = await awaitWithContext(
			Promise.race([browser.response, pasted]),
			withAbortSignal(signal, BACKGROUND_CONTEXT),
		);
		if (signal.aborted) throw new McpSignInCancelledError();
		if (response === null)
			throw new Refusal("The server refused to sign you in.");
		return response;
	} finally {
		browser.close();
		answered.abort();
	}
}
