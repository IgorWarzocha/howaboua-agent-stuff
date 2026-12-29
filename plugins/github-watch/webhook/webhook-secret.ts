import { createSecretKey, type KeyObject } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	openSync,
	readFileSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import {
	bool,
	invalid,
	method,
	nul,
	nullable,
	obj,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	type HttpRoute,
	type PublicAddress,
	PublicAddresses,
} from "@earendil-works/pi-roam/v1/server";
import {
	Sealed,
	Secrets,
	valueUnavailable,
} from "@earendil-works/pi-roam/v1/server/secrets";
import {
	GitHubWatchWebhook,
	type WebhookAddressKind,
	WebhookSecretSource,
} from "../contract.ts";
import { type RoamFacetHost, githubWatchPlugin } from "../plugin.ts";

export const WEBHOOK_PATH = "/howaboua/github-watch/webhook";

const WebhookConfig = githubWatchPlugin.document("webhook-secret", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ sealed: nullable(Sealed) }),
	initial: () => ({ sealed: null }),
	checkpointWhen: () => true,
});

const CONFIG_KEY = "global";

/** Server-local live webhook secret state (never exposed to workers or pages). */
export const WebhookState = githubWatchPlugin.local("webhook-state", {
	version: 1,
	params: {},
	members: {
		sealed: nullable(Sealed),
		configured: bool(),
		source: WebhookSecretSource,
		setSecret: method(obj({ secret: str({ min: 1, max: 4096 }) }), nul()),
		clearSecret: method(obj({}), nul()),
	},
});

// Read only in the server facet. Child processes may inherit the path, not
// the credential. As with the server itself, same-uid programs are trusted.
function webhookSecret(): KeyObject | undefined {
	const path = process.env["HOWABOUA_GITHUB_WEBHOOK_SECRET_FILE"];
	if (!path || !isAbsolute(path) || !process.getuid || !constants.O_NOFOLLOW)
		return;
	try {
		const fd = openSync(
			path,
			constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
		);
		try {
			const info = fstatSync(fd);
			if (
				!info.isFile() ||
				info.uid !== process.getuid() ||
				info.mode & 0o077 ||
				info.size > 258
			)
				return;
			const value = readFileSync(fd, "latin1").replace(/\r?\n$/, "");
			if (/^[!-~]{32,256}$/.test(value))
				return createSecretKey(Buffer.from(value));
		} finally {
			closeSync(fd);
		}
	} catch {
		// Unreadable or unsafe configuration leaves only polling enabled.
		return;
	}
}

function webhookAddressOf(addresses: readonly PublicAddress[]): {
	readonly webhookUrl: string | null;
	readonly addressKind: WebhookAddressKind;
} {
	const host = addresses.find((item) => item.kind === "host");
	if (host) {
		return {
			webhookUrl: `${host.origin.replace(/\/+$/, "")}${WEBHOOK_PATH}`,
			addressKind: "host",
		};
	}
	const relay = addresses.find((item) => item.kind === "relay");
	if (relay) {
		return {
			webhookUrl: `${relay.base.replace(/\/+$/, "")}${WEBHOOK_PATH}`,
			addressKind: "relay",
		};
	}
	return { webhookUrl: null, addressKind: "none" };
}

type ResolvedWebhookKey =
	| { readonly kind: "ready"; readonly key: KeyObject }
	| { readonly kind: "none" }
	| { readonly kind: "unavailable" };

function createWebhookKeyResolver(
	envKey: () => KeyObject | undefined = webhookSecret,
) {
	let cached:
		| { readonly cacheKey: string; readonly key: KeyObject }
		| undefined;

	return async function resolveKey(
		sealed: Sealed | null,
		ctx: Parameters<HttpRoute>[1],
	): Promise<ResolvedWebhookKey> {
		if (sealed === null) {
			cached = undefined;
			const fallback = envKey();
			return fallback ? { kind: "ready", key: fallback } : { kind: "none" };
		}
		const cacheKey = `${sealed.vault}:${sealed.fingerprint}:${sealed.nonce}:${sealed.tag}`;
		if (cached?.cacheKey === cacheKey) {
			return { kind: "ready", key: cached.key };
		}
		const secrets = await ctx.get(Secrets, {});
		let raw: Uint8Array;
		try {
			raw = await secrets.unseal({ sealed }, ctx);
		} catch (error) {
			return { kind: valueUnavailable(error) ? "none" : "unavailable" };
		}
		const buf = Buffer.from(raw);
		try {
			const key = createSecretKey(buf);
			cached = { cacheKey, key };
			return { kind: "ready", key };
		} finally {
			raw.fill(0);
			buf.fill(0);
		}
	};
}

export function serveWebhookSecret(
	host: RoamFacetHost,
	envKey: () => KeyObject | undefined = webhookSecret,
) {
	const fallback = envKey();
	host.serve(WebhookState, (_params, self) => {
		const docs = self.document(WebhookConfig);
		const doc = docs.at(CONFIG_KEY);
		const source = self.derive([doc], ([value]) =>
			value.sealed !== null ? "vault" : fallback ? "env" : "none",
		);
		return {
			sealed: self.derive([doc], ([value]) => value.sealed),
			source,
			configured: self.derive([source], ([value]) => value !== "none"),
			setSecret: async ({ secret }, ctx) => {
				const trimmed = secret.trim();
				if (!trimmed) throw invalid("args", "Webhook secret cannot be empty");
				const bytes = new TextEncoder().encode(trimmed);
				try {
					const secrets = await ctx.get(Secrets, {});
					const sealed = await secrets.seal({ value: bytes }, ctx);
					await docs.change(
						CONFIG_KEY,
						(draft) => {
							draft.sealed = sealed;
						},
						ctx,
					);
				} finally {
					bytes.fill(0);
				}
				return null;
			},
			clearSecret: async (_input, ctx) => {
				await docs.change(
					CONFIG_KEY,
					(draft) => {
						draft.sealed = null;
					},
					ctx,
				);
				return null;
			},
		};
	});

	host.serve(
		GitHubWatchWebhook,
		(_params, _principal, _admitted, self) => {
			const state = self.get(WebhookState, {});
			const addresses = self.registry(PublicAddresses);
			const address = self.derive([addresses], ([list]) =>
				webhookAddressOf(list),
			);
			return {
				configured: state.configured,
				source: state.source,
				webhookUrl: self.derive([address], ([value]) => value.webhookUrl),
				addressKind: self.derive([address], ([value]) => value.addressKind),
				setSecret: (input, ctx) => state.setSecret(input, ctx),
				clearSecret: (input, ctx) => state.clearSecret(input, ctx),
			};
		},
		{ admit: admitOwner },
	);

	return createWebhookKeyResolver(() => fallback);
}
