import {
	bool,
	type Context,
	invalid,
	method,
	nul,
	nullable,
	obj,
	type Provider,
	str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { Sealed, Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { GoogleUltraSettings, UltraSource } from "./contract.ts";
import { googlePlugin } from "./plugin.ts";
import { googleAiUltraProvider } from "./shared/ultra.js";

type ServerHost = Parameters<
	typeof import("@earendil-works/pi-roam/v1").contribute
>[0];
type ServerContext = Parameters<
	ReturnType<typeof googlePlugin.thingValue>["start"]
>[2];

const UltraOAuthDoc = googlePlugin.document("ultra-oauth", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({
		clientId: str(),
		clientSecret: nullable(Sealed),
	}),
	initial: () => ({ clientId: "", clientSecret: null }),
	checkpointWhen: () => true,
});

const CONFIG_KEY = "global";

export const UltraOAuth = googlePlugin.local("ultra-oauth-state", {
	version: 1,
	params: {},
	members: {
		clientId: str(),
		clientSecret: nullable(Sealed),
		configured: bool(),
		source: UltraSource,
		revision: str(),
		save: method(
			obj({
				clientId: str({ min: 1, max: 512 }),
				clientSecret: str({ min: 1, max: 4096 }),
			}),
			nul(),
		),
		clear: method(obj({}), nul()),
	},
});

function envUltraCredentials() {
	const clientId = process.env["HOWABOUA_GOOGLE_ULTRA_CLIENT_ID"]?.trim() ?? "";
	const clientSecret =
		process.env["HOWABOUA_GOOGLE_ULTRA_CLIENT_SECRET"]?.trim() ?? "";
	return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

export function serveUltraOAuth(host: ServerHost) {
	let cached:
		| { readonly cacheKey: string; readonly provider: Provider }
		| undefined;

	host.serve(UltraOAuth, (_params, self) => {
		const docs = self.document(UltraOAuthDoc);
		const doc = docs.at(CONFIG_KEY);
		const env = envUltraCredentials();
		const source = self.derive([doc], ([value]) =>
			value.clientId && value.clientSecret !== null
				? "vault"
				: env
					? "env"
					: "none",
		);
		const clientId = self.derive([doc, source], ([value, currentSource]) =>
			currentSource === "vault"
				? value.clientId
				: currentSource === "env"
					? (env?.clientId ?? "")
					: "",
		);
		return {
			clientId,
			clientSecret: self.derive([doc], ([value]) => value.clientSecret),
			source,
			configured: self.derive([source], ([value]) => value !== "none"),
			revision: self.derive(
				[doc, source],
				([value, currentSource]) =>
					`${currentSource}:${value.clientId}:${value.clientSecret?.nonce ?? ""}:${value.clientSecret?.tag ?? ""}`,
			),
			save: async ({ clientId: rawId, clientSecret: rawSecret }, ctx) => {
				const trimmedId = rawId.trim();
				const trimmedSecret = rawSecret.trim();
				if (!trimmedId || !trimmedSecret) {
					throw invalid(
						"args",
						"OAuth Client ID and Client Secret are required",
					);
				}
				const bytes = new TextEncoder().encode(trimmedSecret);
				try {
					const secrets = await ctx.get(Secrets, {});
					const sealed = await secrets.seal({ value: bytes }, ctx);
					await docs.change(
						CONFIG_KEY,
						(draft) => {
							draft.clientId = trimmedId;
							draft.clientSecret = sealed;
						},
						ctx,
					);
				} finally {
					bytes.fill(0);
				}
				return null;
			},
			clear: async (_input, ctx) => {
				await docs.change(
					CONFIG_KEY,
					(draft) => {
						draft.clientId = "";
						draft.clientSecret = null;
					},
					ctx,
				);
				cached = undefined;
				return null;
			},
		};
	});

	host.serve(
		GoogleUltraSettings,
		(_params, _principal, _admitted, self) => {
			const ultra = self.get(UltraOAuth, {});
			return {
				configured: ultra.configured,
				source: ultra.source,
				clientId: ultra.clientId,
				save: (input, ctx) => ultra.save(input, ctx),
				clear: (input, ctx) => ultra.clear(input, ctx),
			};
		},
		{ admit: admitOwner },
	);

	return async function resolveUltraProvider(
		ctx: Pick<ServerContext, "get"> & Context,
	): Promise<Provider | undefined> {
		const ultra = await ctx.get(UltraOAuth, {});
		const clientId = ultra.clientId.value;
		const sealed = ultra.clientSecret.value;
		if (clientId && sealed !== null) {
			const cacheKey = `${clientId}:${sealed.vault}:${sealed.fingerprint}:${sealed.nonce}:${sealed.tag}`;
			if (cached?.cacheKey === cacheKey) return cached.provider;
			const secrets = await ctx.get(Secrets, {});
			let raw: Uint8Array;
			try {
				raw = await secrets.unseal({ sealed }, ctx);
			} catch {
				return undefined;
			}
			try {
				const clientSecret = new TextDecoder().decode(raw).trim();
				if (!clientSecret) return undefined;
				const provider = googleAiUltraProvider({ clientId, clientSecret });
				cached = { cacheKey, provider };
				return provider;
			} finally {
				raw.fill(0);
			}
		}
		cached = undefined;
		const env = envUltraCredentials();
		return env ? googleAiUltraProvider(env) : undefined;
	};
}
