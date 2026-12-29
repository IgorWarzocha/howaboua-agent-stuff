// A server's sign-in as Secrets keeps it, and the requests' tokens from it.
import {
	createMcpAuthProvider,
	type McpAuthProvider,
	type McpClientMetadataDocuments,
	type McpOAuthServerStore,
	type McpOAuthState,
	type OAuthChallenge,
} from "@earendil-works/pi-roam/v1/server";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type Reference,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	type Secrets,
	withSecret,
} from "@earendil-works/pi-roam/v1/server/secrets";
import { type OwnApp, ownAppSettings } from "./own-app.ts";

/** pi.dev lists `/callback` on this machine, on any port. Elsewhere Pi registers itself. */
const PI_DOCUMENTS: McpClientMetadataDocuments = {
	baseUrl: "https://pi.dev/oauth",
	listsRedirectUrl: (redirectUrl) => {
		const url = new URL(redirectUrl);
		return (
			url.protocol === "http:" &&
			(url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
			url.pathname === "/callback"
		);
	},
};
export const PI_CLIENT = {
	clientName: "Pi",
	clientMetadataDocuments: PI_DOCUMENTS,
} as const;

export type McpOAuthSettings = ReturnType<
	Parameters<typeof createMcpAuthProvider>[0]["settings"]
>;

/** A finished sign-in, and what it is for: a server's address, or the key of a server of an mcp.json file. */
export interface Credential {
	readonly url: string;
	readonly state: McpOAuthState;
	readonly app?: OwnApp;
}

/** What Secrets holds. Sign-ins without an own app are the bare state, as before there were any. */
type Kept =
	| McpOAuthState
	| { readonly state: McpOAuthState; readonly app: OwnApp };

export const keptCredential = ({ app, state }: Omit<Credential, "url">): Kept =>
	app ? { state, app } : state;

const readKept = (bytes: Uint8Array): Omit<Credential, "url"> => {
	const kept = JSON.parse(new TextDecoder().decode(bytes)) as Kept;
	return "app" in kept ? kept : { state: kept };
};

/** The own app a kept sign-in was made with. */
export const keptApp = (
	secrets: Reference<typeof Secrets>,
	thing: ThingId,
	token: string,
	context: Context,
): Promise<OwnApp | undefined> =>
	withSecret(
		secrets,
		{ thing, token },
		(bytes) => readKept(bytes).app,
		context,
	);

/** The one writer of a kept sign-in while its server is connected: a rotated token is used once. */
class SecretStore implements McpOAuthServerStore {
	readonly #secrets: Reference<typeof Secrets>;
	readonly #thing: ThingId;
	readonly #token: string;
	#kept: Promise<Omit<Credential, "url">> | undefined;
	/** Of the sign-in read last. */
	app: OwnApp | undefined;
	#turn: Promise<unknown> = Promise.resolve();

	constructor(
		secrets: Reference<typeof Secrets>,
		thing: ThingId,
		token: string,
	) {
		this.#secrets = secrets;
		this.#thing = thing;
		this.#token = token;
	}

	async load(): Promise<McpOAuthState> {
		const reading = (this.#kept ??= withSecret(
			this.#secrets,
			{ thing: this.#thing, token: this.#token },
			readKept,
			BACKGROUND_CONTEXT,
		));
		try {
			const { app, state } = await reading;
			this.app = app;
			return structuredClone(state);
		} catch (error) {
			if (this.#kept === reading) this.#kept = undefined;
			throw error;
		}
	}

	/** Saves under no caller's context: tokens the server already rotated must not get lost. */
	async save(state: McpOAuthState): Promise<void> {
		const { app } = this;
		const kept = { state: structuredClone(state), ...(app ? { app } : {}) };
		const value = new TextEncoder().encode(
			JSON.stringify(keptCredential(kept)),
		);
		try {
			await this.#secrets.replace(
				{ thing: this.#thing, token: this.#token, value },
				BACKGROUND_CONTEXT,
			);
		} finally {
			value.fill(0);
		}
		this.#kept = Promise.resolve(kept);
	}

	withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
		const next = this.#turn.then(run, run);
		this.#turn = next.catch(() => undefined);
		return next;
	}
}

interface SignedIn {
	readonly url: string;
	readonly onChallenge: (challenge: OAuthChallenge) => void;
	/** What refreshes go out with; the machine's own unless given. */
	readonly fetch?: typeof globalThis.fetch;
}

export function signedInProvider(
	secrets: Reference<typeof Secrets>,
	thing: ThingId,
	token: string,
	{ fetch, onChallenge, url }: SignedIn,
): McpAuthProvider {
	const store = new SecretStore(secrets, thing, token);
	return createMcpAuthProvider({
		serverUrl: url,
		store,
		// Asked for only after the sign-in was read.
		settings: () => ownAppSettings(url, store.app),
		...PI_CLIENT,
		onChallenge,
		...(fetch ? { fetch } : {}),
	});
}
