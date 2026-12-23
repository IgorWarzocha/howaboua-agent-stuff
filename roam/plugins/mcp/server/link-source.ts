// Where a connection's server comes from: what to connect to, what is saved for it and how its requests go out.
import type {
	Context,
	NativeWatchable,
	Problem,
} from "@earendil-works/pi-roam/v1";
import type {
	McpAuthProvider,
	McpTransport as ClientTransport,
	OAuthChallenge,
} from "@earendil-works/pi-roam/v1/server";
import type { StoredSubscription } from "./store.ts";

export type Fetch = typeof globalThis.fetch;

export interface Saved {
	/** Changes with what the server is: another one is another server. Null while there is none. */
	readonly target: string | null;
	/** What messages about it call it. */
	readonly label: string;
	/** The sign-in's Secrets token, `""` without one. */
	readonly token: string;
	/** Changes with the headers or variables it gets, `""` without any. */
	readonly values: string;
	/** The approved version of each skill, by address. */
	readonly skills: Readonly<Record<string, string>>;
	readonly subscriptions: readonly StoredSubscription[];
	/** 0 for the usual limit. */
	readonly timeoutMs: number;
}

export const NOTHING_SAVED: Saved = {
	target: null,
	label: "The server",
	token: "",
	values: "",
	skills: {},
	subscriptions: [],
	timeoutMs: 0,
};

export interface Opening {
	/** The kept sign-in; undefined without one, or where none is possible. */
	readonly provider: McpAuthProvider | undefined;
	/** What HTTP requests go out with; undefined for the machine's own. */
	readonly fetch: Fetch | undefined;
	readonly transport: (fetch: Fetch) => ClientTransport;
}

export interface LinkSource {
	readonly saved: NativeWatchable<Saved>;
	/** Changes when `blocked` may answer something else. */
	readonly allowed: NativeWatchable<unknown>;
	/** Why it may not run now, if so. */
	readonly blocked: () => Block | undefined;
	readonly open: (
		saved: Saved,
		onChallenge: (challenge: OAuthChallenge) => void,
		context: Context,
	) => Promise<Opening>;
	readonly approveSkill: (
		uri: string,
		version: string,
		context: Context,
	) => Promise<unknown>;
	readonly saveSubscription: (
		subscription: StoredSubscription,
		added: boolean,
		context: Context,
	) => Promise<unknown>;
	readonly removeSubscription: (
		id: string,
		context: Context,
	) => Promise<unknown>;
}

interface Block {
	readonly problem: Problem;
	readonly error: () => Error;
}
