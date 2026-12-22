// A server's sign-in as Secrets keeps it, and the requests' tokens from it.
import {
	createMcpAuthProvider,
	type McpAuthProvider,
	type McpClientMetadataDocuments,
	type McpOAuthServerStore,
	type McpOAuthState,
	type OAuthChallenge,
} from "@earendil-works/pi-roam/v1/server";
import { BACKGROUND_CONTEXT, type Reference } from "@earendil-works/pi-roam/v1";
import {
	type Secrets,
	withSecret,
} from "@earendil-works/pi-roam/v1/server/secrets";
import type { McpServerId } from "../contract.ts";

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

/** A finished sign-in, and the address it was made at. */
export interface Credential {
	readonly url: string;
	readonly state: McpOAuthState;
}

export const encode = (state: McpOAuthState) =>
	new TextEncoder().encode(JSON.stringify(state));

/** The one writer of a kept sign-in while its server is connected: a rotated token is used once. */
class SecretStore implements McpOAuthServerStore {
	readonly #secrets: Reference<typeof Secrets>;
	readonly #server: McpServerId;
	readonly #token: string;
	#state: Promise<McpOAuthState> | undefined;
	#turn: Promise<unknown> = Promise.resolve();

	constructor(
		secrets: Reference<typeof Secrets>,
		server: McpServerId,
		token: string,
	) {
		this.#secrets = secrets;
		this.#server = server;
		this.#token = token;
	}

	async load(): Promise<McpOAuthState> {
		const reading = (this.#state ??= withSecret(
			this.#secrets,
			{ thing: this.#server, token: this.#token },
			(bytes) => JSON.parse(new TextDecoder().decode(bytes)) as McpOAuthState,
			BACKGROUND_CONTEXT,
		));
		try {
			return structuredClone(await reading);
		} catch (error) {
			if (this.#state === reading) this.#state = undefined;
			throw error;
		}
	}

	/** Saves under no caller's context: tokens the server already rotated must not get lost. */
	async save(state: McpOAuthState): Promise<void> {
		const value = encode(state);
		try {
			await this.#secrets.replace(
				{ thing: this.#server, token: this.#token, value },
				BACKGROUND_CONTEXT,
			);
		} finally {
			value.fill(0);
		}
		this.#state = Promise.resolve(structuredClone(state));
	}

	withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
		const next = this.#turn.then(run, run);
		this.#turn = next.catch(() => undefined);
		return next;
	}
}

export function signedInProvider(
	secrets: Reference<typeof Secrets>,
	server: McpServerId,
	token: string,
	url: string,
	onChallenge: (challenge: OAuthChallenge) => void,
): McpAuthProvider {
	return createMcpAuthProvider({
		serverUrl: url,
		store: new SecretStore(secrets, server, token),
		settings: () => ({}),
		...PI_CLIENT,
		onChallenge,
	});
}
