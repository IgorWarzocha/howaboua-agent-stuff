// The browser's part of a sign-in: the service's page, and the way back to Pi.
import {
	completeMcpSignIn,
	listenForLoopbackSignIn,
	type McpOAuthServerStore,
	type McpOAuthState,
	McpSignInCancelledError,
	type OAuthChallenge,
	startMcpSignIn,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-roam/v1/server";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	type CredentialInteraction,
	type OAuthReturnHandler,
	returnPageHtml,
} from "@earendil-works/pi-roam/v1/server/auth";
import { type McpOAuthSettings, PI_CLIENT } from "./credential.ts";
import { Refusal } from "./refusal.ts";

const RETURN_TO_PI =
	"After signing in, switch back to Pi. If the return page doesn't open, copy its address.";
const RETURN_TO_LOCAL =
	"Sign in on the server's page. If your browser then shows a page that can't be opened, copy that page's address.";
const PASTE = "Paste the address your browser ended on.";

export async function signIn(
	server: {
		serverUrl: string;
		settings: McpOAuthSettings;
		fetch?: typeof globalThis.fetch;
	},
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
	const client = { ...server, store, ...PI_CLIENT };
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
