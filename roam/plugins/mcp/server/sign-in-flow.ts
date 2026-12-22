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
	waitForLoopbackSignIn,
} from "@earendil-works/pi-roam/v1/server";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	isLoopback,
	type JsonValue,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	type CredentialFlow,
	type CredentialInteraction,
	OAUTH_CALLBACK_PATH,
	type OAuthReturnHandler,
	returnPageHtml,
} from "@earendil-works/pi-roam/v1/server/auth";
import type { McpServerId } from "../contract.ts";
import { messages } from "../messages.ts";
import { MCP_FLOW, OAUTH, OAUTH_LOOPBACK } from "../sign-in-methods.ts";
import { type Credential, PI_CLIENT } from "./credential.ts";
import { McpLink } from "./link-contract.ts";
import { McpStore } from "./store.ts";

/** Words for the person. Everything else that fails is told in general terms: servers may echo secrets. */
class Refusal extends Error {}

const RETURN_TO_PI =
	"After signing in, switch back to Pi. If the return page doesn't open, copy its address.";
const RETURN_TO_LOCAL =
	"Sign in on the server's page. If your browser then shows a page that can't be opened, copy that page's address.";
const PASTE = "Paste the address your browser ended on.";

export function mcpSignInFlow(
	returns: () => OAuthReturnHandler | undefined,
): CredentialFlow {
	return {
		flow: MCP_FLOW,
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
		run: async (interaction, { browserOrigin, method, thing }, ctx) => {
			if (thing === null)
				throw new Refusal("Sign in from the MCP server's settings.");
			// Only this plugin's kind starts the flow, for its own thing.
			const server = thing as McpServerId;
			const stored = await (
				await ctx.get(McpStore, {})
			).servers.get(server, ctx);
			if (stored?.transport?.kind !== "http")
				throw new Refusal("Only a server with a web address signs in.");
			const { url } = stored.transport;
			const address = new URL(url);
			if (address.protocol !== "https:" && !isLoopback(address))
				throw new Refusal(
					"Signing in needs the server's address to start with https://.",
				);
			const { error, resourceMetadataUrl, scope } = await (
				await ctx.get(McpLink, { server })
			).challenge(ctx);
			const secureReturn =
				method === OAUTH && browserOrigin?.startsWith("https://") === true
					? new URL(OAUTH_CALLBACK_PATH, browserOrigin).href
					: undefined;
			try {
				const state = await signIn(
					url,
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
				const credential: Credential = { url, state };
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
	url: string,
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
	const client = { serverUrl: url, store, settings: {}, ...PI_CLIENT };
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
