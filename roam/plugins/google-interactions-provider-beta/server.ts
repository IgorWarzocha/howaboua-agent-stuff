import {
	allow,
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	constant,
	type Context,
	contribute,
	defineFacet,
	deny,
	EpochMs,
	forbidden,
	invalid,
	method,
	NO_TIME,
	obj,
	type Provider,
	type Source,
	type Static,
	str,
	ThingsList,
	untilAborted,
	withAbortSignal,
	type WorkspaceId,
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
	callerKey,
	loadProvider,
	ServerRuntime,
	Things,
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
import {
	type GoogleId,
	GoogleKind,
	GoogleStatus,
	type ProviderStatus,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { googleAiUltraProviderId, googleProviderId } from "./shared/model.ts";
import { serveUltraOAuth, UltraOAuth } from "./ultra-oauth.ts";
import { fetchUltraUsage, type UltraUsage } from "./usage.ts";

type ServerContext = Parameters<typeof LoginValue.start>[2];
const USAGE_TIMEOUT_MS = 5000;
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

function googleFlow(
	configured: boolean,
	getUltra: (ctx: Context) => Promise<Provider | undefined>,
): CredentialFlow {
	const studio = piAiFlow(
		flow,
		{ apiKey: messages.message("apiKeyLabel") },
		studioProvider,
	);
	if (!configured) return studio;
	const oauthMeta = piAiFlow(
		flow,
		{ oauth: messages.message("oauthLabel") },
		async () => {
			throw signInAgain();
		},
	);
	return {
		flow,
		methods: [...oauthMeta.methods, ...studio.methods],
		failures: "pi-ai",
		async run(interaction, options, ctx) {
			if (options.method !== "oauth")
				return studio.run(interaction, options, ctx);
			const ultra = await getUltra(ctx);
			if (!ultra) throw signInAgain();
			const subscription = piAiFlow(
				flow,
				{ oauth: messages.message("oauthLabel") },
				async () => ultra,
			);
			return subscription.run(interaction, options, ctx);
		},
	};
}

export default defineFacet((host, self) => {
	const resolveUltraProvider = serveUltraOAuth(host);

	contribute(host, googlePlugin.id("credential-flows"), (part) => {
		const ultra = part.get(UltraOAuth, {});
		const runtime = part.registry(ServerRuntime);
		const getUltra = (ctx: Context) =>
			runtime.value.host.root((root) => resolveUltraProvider(root), ctx);
		const flows = part.writable<readonly CredentialFlow[]>([
			googleFlow(false, getUltra),
		]);
		part.on(ultra.configured, ({ value }) => {
			flows.set([googleFlow(value, getUltra)]);
		});
		part.onLive(async (ctx) => {
			flows.set([googleFlow(ultra.configured.value, getUltra)]);
			await untilAborted(ctx);
		});
		part.contribute(CredentialFlows, flows);
	});

	host.serve(Account, ({ thing }, local) => {
		const login = LoginValue.at(local, thing);
		const ultraState = local.get(UltraOAuth, {});
		const runtime = local.registry(ServerRuntime);
		const studio = local.writable<Provider | undefined>(undefined);
		const ultra = local.writable<Provider | undefined>(undefined);
		let liveCtx: Context | undefined;
		const refreshUltra = async (ctx: Context) => {
			const next = await runtime.value.host
				.root((root) => resolveUltraProvider(root), ctx)
				.catch(() => undefined);
			if (!ctx.abortSignal?.aborted && liveCtx === ctx) ultra.set(next);
		};
		local.on(ultraState.revision, () => {
			if (liveCtx && !liveCtx.abortSignal?.aborted) void refreshUltra(liveCtx);
		});
		local.onLive(async (ctx) => {
			liveCtx = ctx;
			const [nextStudio] = await Promise.all([
				studioProvider().catch(() => undefined),
				refreshUltra(ctx),
			]);
			if (!ctx.abortSignal?.aborted && liveCtx === ctx) studio.set(nextStudio);
			try {
				await untilAborted(ctx);
			} finally {
				if (liveCtx === ctx) liveCtx = undefined;
			}
		});
		return {
			method: local.derive([login.value], ([current]) => current.method),
			rows: modelRows(
				local,
				local.derive([login.value, studio, ultra], ([current, google, sub]) => {
					const provider = current.method === "oauth" ? sub : google;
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
					account.method.value === "oauth"
						? await resolveUltraProvider(ctx)
						: await studioProvider();
				const model = pi?.getModels().find((model) => model.id === modelId);
				return model && modelDefinition(model);
			},
		},
	]);

	host.serve(
		GoogleStatus,
		(_params, _principal, { session }, object) => {
			const ultra = object.get(UltraOAuth, {});
			return {
				inspect: async ({ includeUsage }, ctx) => {
					if (
						ctx.principal?.kind !== "worker" ||
						ctx.principal.session !== session
					) {
						throw forbidden(
							"Only the session worker can inspect Google provider status",
						);
					}
					const key = callerKey(ctx.principal);
					const workspace = session as unknown as WorkspaceId;
					const [things, listed] = await Promise.all([
						ctx.get(Things, {}),
						ctx.get(ThingsList, {
							workspace,
							kind: GoogleKind.name,
							from: "",
						}),
					]);
					const watch = await listed.list.watch(ctx);
					let rows;
					try {
						rows = [...watch.value.rows];
					} finally {
						await watch.stop();
					}

					const providers: ProviderStatus[] = [];
					for (const row of rows) {
						if (row.hidden || !row.available) continue;
						const answer = await things.answerOf(
							{ workspace, thing: row.thing, callerKey: key },
							ctx,
						);
						if (
							!answer ||
							answer.kind !== GoogleKind.name ||
							!answer.ticks.includes("use")
						) {
							continue;
						}
						const held = await ctx.get(GoogleKind.contract, {
							workspace,
							thing: row.thing,
						});
						const info = held.info.value;
						const modelsWatch = await held.models.watch(ctx);
						let modelCount = 0;
						try {
							modelCount = modelsWatch.value.rows.length;
						} finally {
							await modelsWatch.stop();
						}
						const cache = held.promptCache.value;
						let usage: UltraUsage | undefined;
						let usageError: string | undefined;
						if (
							includeUsage &&
							info.method === "oauth" &&
							info.status === "signedIn" &&
							held.authorize
						) {
							const timeout = AbortSignal.timeout(USAGE_TIMEOUT_MS);
							const signal = ctx.abortSignal
								? AbortSignal.any([ctx.abortSignal, timeout])
								: timeout;
							const bounded = withAbortSignal(signal, ctx);
							try {
								const { auth } = await held.authorize({}, bounded);
								usage = await fetchUltraUsage(auth, signal);
							} catch (error) {
								usageError =
									error instanceof Error ? error.message : String(error);
							}
						}
						providers.push({
							thing: row.thing,
							name: answer.name,
							method: info.method,
							status: info.status,
							promptCache: cache.warm,
							promptCacheRetention: cache.retention,
							modelCount,
							...(usage ? { usage } : {}),
							...(usageError ? { usageError } : {}),
						});
					}
					return {
						ultraConfigured: ultra.configured.value,
						ultraSource: ultra.source.value,
						providers,
					};
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("Worker only"),
				),
		},
	);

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
			const ultraState = object.get(UltraOAuth, {});
			const runtime = object.registry(ServerRuntime);
			const secrets = object.get(Secrets, {});
			const authorize = async (ctx: ServerContext) => {
				const current = login.value.value;
				const pi =
					current.method === "oauth"
						? await resolveUltraProvider(ctx)
						: await studioProvider();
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
				info: object.derive(
					[login.value, ultraState.configured],
					([current, ultraReady]): ModelProviderInfo => ({
						providerType: (current.method === "oauth"
							? googleAiUltraProviderId
							: googleProviderId) as ProviderTypeId,
						providerName: "Howaboua Google",
						method: current.method,
						status:
							current.token &&
							!current.failedAt &&
							(current.method !== "oauth" || ultraReady)
								? "signedIn"
								: "signInAgain",
						catalog: { kind: "listed" },
					}),
				),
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
