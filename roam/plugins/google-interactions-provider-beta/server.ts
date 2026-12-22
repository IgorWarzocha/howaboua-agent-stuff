import {
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	type Context,
	defineFacet,
	EpochMs,
	invalid,
	method,
	NO_TIME,
	obj,
	type Provider,
	type Source,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	PromptCache,
	type ProviderTypeId,
	SignInMethod,
} from "@earendil-works/pi-roam/v1/providers";
import {
	loadProvider,
	ServerRuntime,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	CredentialFlows,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	authorizeStored,
	CredentialChange,
	type CredentialRow,
	modelDefinition,
	ModelDefinitions,
	modelInfo,
	modelRows,
	ModelRows,
	piAiFlow,
	setPromptCache,
	type StoredCredential,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type GoogleId, GoogleKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { googleAiUltraProviderId, googleProviderId } from "./shared/model.ts";
import { googleAiUltraProvider } from "./shared/ultra.js";
import { fetchUltraUsage } from "./usage.ts";

type ServerContext = Parameters<typeof LoginValue.start>[2];
const flow = flowOf(GoogleKind);
const Login = obj({
	token: str(),
	method: SignInMethod,
	failedAt: EpochMs,
	holder: str(),
});
type Login = Static<typeof Login>;
const LoginValue = googlePlugin.thingValue(GoogleKind, "login", {
	version: 1,
	schema: Login,
	empty: {
		token: "",
		method: "api_key",
		failedAt: NO_TIME,
		holder: "",
	} satisfies Login,
});
const CacheValue = googlePlugin.thingValue(GoogleKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

// Read the current sign-in for both model lists and definitions, including after reload.
const Account = googlePlugin.local("account", {
	version: 1,
	params: { thing: str<GoogleId>() },
	members: {
		rows: ModelRows,
		method: SignInMethod,
		settle: method(obj({ token: str(), change: CredentialChange }), bool()),
	},
});

async function studioProvider(): Promise<Provider> {
	const provider = await loadProvider(googleProviderId);
	if (!provider) throw new Error("Google provider unavailable");
	return provider;
}

function ultraProvider() {
	const clientId = process.env["HOWABOUA_GOOGLE_ULTRA_CLIENT_ID"]?.trim();
	const clientSecret =
		process.env["HOWABOUA_GOOGLE_ULTRA_CLIENT_SECRET"]?.trim();
	return clientId && clientSecret
		? googleAiUltraProvider({ clientId, clientSecret })
		: undefined;
}

function signInAgain() {
	const message = messages.message("signInAgain");
	return invalid("args", message.key, { message });
}

async function saveLogin(
	thing: GoogleId,
	by: Source | Caller,
	attempt: AttemptId,
	ctx: ServerContext,
): Promise<Login> {
	if (by.kind !== "person") {
		const message = messages.message("personRequired");
		throw invalid("args", message.key, { message });
	}
	const { token, metadata } = await saveSignInCredential<SignInMethod>(
		{ thing, person: by.person, attempt, flow, binding: "unbound" },
		(value) => {
			if (
				!value ||
				typeof value !== "object" ||
				!("type" in value) ||
				(value.type !== "oauth" && value.type !== "api_key")
			)
				throw signInAgain();
			return { value, metadata: value.type };
		},
		ctx,
	);
	return { token, method: metadata, failedAt: NO_TIME, holder: "" };
}

function applyChange(login: Login, change: CredentialChange) {
	login.method = change.method ?? login.method;
	login.holder = change.holder ?? login.holder;
	login.failedAt = change.failedAt ?? login.failedAt;
}

function credentialRow(
	host: CredentialRow["host"],
	secrets: CredentialRow["secrets"],
	thing: GoogleId,
	login: ReturnType<typeof LoginValue.at>,
	provider: Provider,
): CredentialRow {
	return {
		host,
		secrets,
		models: async () => provider.getModels(),
		async step<T>(
			decide: (row: StoredCredential | undefined) => {
				readonly change?: CredentialChange;
				readonly answer: T;
			},
			context: Context,
		) {
			let answer!: T;
			await host.root(
				(ctx) =>
					login.update((current) => {
						const decision = decide(
							current.token ? { thing, ...current } : undefined,
						);
						if (decision.change) applyChange(current, decision.change);
						answer = decision.answer;
						return current;
					}, ctx),
				context,
			);
			return answer;
		},
		// A rotating refresh token may outlive its caller and even this server facet.
		settleLater: (token, change) =>
			host.root(async (ctx) => {
				const account = await ctx.get(Account, { thing });
				return account.settle({ token, change }, ctx);
			}, BACKGROUND_CONTEXT),
	};
}

function googleFlow(ultra: Provider | undefined): CredentialFlow {
	const studio = piAiFlow(
		flow,
		{ apiKey: messages.message("apiKeyLabel") },
		studioProvider,
	);
	if (!ultra) return studio;
	const subscription = piAiFlow(
		flow,
		{ oauth: messages.message("oauthLabel") },
		async () => ultra,
	);
	return {
		flow,
		methods: [...subscription.methods, ...studio.methods],
		failures: "pi-ai",
		run(interaction, options, ctx) {
			const selected = options.method === "oauth" ? subscription : studio;
			return selected.run(interaction, options, ctx);
		},
	};
}

export default defineFacet((host, self) => {
	const ultra = ultraProvider();
	self.contribute(CredentialFlows, [googleFlow(ultra)]);

	host.serve(Account, ({ thing }, local) => {
		const login = LoginValue.at(local, thing);
		const studio = local.writable<Provider | undefined>(undefined);
		local.open(
			async () => {
				studio.set(await studioProvider());
			},
			() => {},
		);
		return {
			method: local.derive([login.value], ([current]) => current.method),
			rows: modelRows(
				local,
				local.derive([login.value, studio], ([current, google]) => {
					const provider = current.method === "oauth" ? ultra : google;
					return provider?.getModels().map(modelInfo) ?? [];
				}),
			),
			settle: async ({ token, change }, ctx) => {
				let matched = false;
				await login.update((current) => {
					matched = current.token === token;
					if (matched) applyChange(current, change);
					return current;
				}, ctx);
				return matched;
			},
		};
	});
	self.contribute(ModelDefinitions, [
		{
			kind: GoogleKind.name,
			definition: async (provider, modelId, ctx) => {
				const account = await ctx.get(Account, { thing: provider as GoogleId });
				const pi =
					account.method.value === "oauth" ? ultra : await studioProvider();
				const model = pi?.getModels().find((model) => model.id === modelId);
				return model && modelDefinition(model);
			},
		},
	]);

	thingServer(host, GoogleKind, {
		policy: { restrict: {} },
		values: [LoginValue, CacheValue],
		making: async ({ thing, input, by }, ctx) => {
			await LoginValue.start(
				thing,
				await saveLogin(thing, by, input.attempt, ctx),
				ctx,
			);
		},
		implement: ({ thing, caller, self: object }) => {
			const login = LoginValue.at(object, thing);
			const promptCache = CacheValue.at(object, thing);
			const account = object.get(Account, { thing });
			const runtime = object.registry(ServerRuntime);
			const secrets = object.get(Secrets, {});
			const authorize = async (ctx: ServerContext) => {
				const current = login.value.value;
				const pi = current.method === "oauth" ? ultra : await studioProvider();
				if (!pi || !current.token) throw signInAgain();
				const row = credentialRow(
					runtime.value.host,
					secrets,
					thing,
					login,
					pi,
				);
				return authorizeStored(
					{ thing, ...current },
					pi,
					row,
					ctx,
					ctx.abortSignal,
				);
			};
			return {
				info: object.derive([login.value], ([current]): ModelProviderInfo => ({
					providerType: (current.method === "oauth"
						? googleAiUltraProviderId
						: googleProviderId) as ProviderTypeId,
					providerName: "Howaboua Google",
					method: current.method,
					status:
						current.token &&
						!current.failedAt &&
						(current.method !== "oauth" || ultra)
							? "signedIn"
							: "signInAgain",
					catalog: { kind: "listed" },
				})),
				models: object.list("models", account.rows).value,
				modelsRefreshedAt: object.derive([], () => ({ kind: "none" as const })),
				refreshModels: async () => {
					throw invalid("args", "Google uses the bundled model catalog");
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) =>
					setPromptCache(promptCache, change, ctx),
				authorize: (_, ctx) => authorize(ctx),
				refreshUsage: async (_, ctx) => {
					if (login.value.value.method !== "oauth") throw signInAgain();
					const { auth } = await authorize(ctx);
					return fetchUltraUsage(auth, ctx.abortSignal);
				},
				signInAgain: async ({ attempt }, ctx) => {
					const next = await saveLogin(thing, caller, attempt, ctx);
					let previous = "";
					await login.update((current) => {
						previous = current.token;
						return next;
					}, ctx);
					if (previous) await secrets.remove({ thing, token: previous }, ctx);
					return null;
				},
			};
		},
	});
});
