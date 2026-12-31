import {
	allow,
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	constant,
	type Context,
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
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import {
	callerKey,
	loadProvider,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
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
	type GrokId,
	GrokKind,
	type GrokProviderStatus,
	GrokStatus,
} from "./contract.ts";
import { registerImages } from "./images-server.ts";
import { messages } from "./messages.ts";
import { grokPlugin } from "./plugin.ts";

type ServerContext = Parameters<typeof LoginValue.start>[2];
const flow = flowOf(GrokKind);
const Login = obj({
	token: str(),
	failedAt: EpochMs,
	holder: str(),
});
type Login = Static<typeof Login>;
const LoginValue = grokPlugin.thingValue(GrokKind, "login", {
	version: 1,
	schema: Login,
	empty: {
		token: "",
		failedAt: NO_TIME,
		holder: "",
	} satisfies Login,
});
const CacheValue = grokPlugin.thingValue(GrokKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

const Account = grokPlugin.local("account", {
	version: 1,
	params: { thing: str<GrokId>() },
	members: {
		rows: ModelRows,
		settle: method(obj({ token: str(), change: CredentialChange }), bool()),
	},
});

async function xaiProvider(): Promise<Provider> {
	const provider = await loadProvider("xai");
	if (!provider?.auth.oauth)
		throw new Error("xAI subscription login unavailable");
	return provider;
}

function chatModels(provider: Provider) {
	return provider
		.getModels()
		.filter((model) => model.api === "openai-responses");
}

function signInAgain() {
	const message = messages.message("signInAgain");
	return invalid("args", message.key, { message });
}

async function saveLogin(
	thing: GrokId,
	by: Source | Caller,
	attempt: AttemptId,
	ctx: ServerContext,
): Promise<Login> {
	if (by.kind !== "person") {
		const message = messages.message("personRequired");
		throw invalid("args", message.key, { message });
	}
	const { token } = await saveSignInCredential(
		{ thing, person: by.person, attempt, flow, binding: "unbound" },
		(value) => {
			if (
				!value ||
				typeof value !== "object" ||
				!("type" in value) ||
				value.type !== "oauth"
			)
				throw signInAgain();
			return { value, metadata: null };
		},
		ctx,
	);
	return { token, failedAt: NO_TIME, holder: "" };
}

function applyChange(login: Login, change: CredentialChange) {
	login.holder = change.holder ?? login.holder;
	login.failedAt = change.failedAt ?? login.failedAt;
}

function credentialRow(
	host: CredentialRow["host"],
	secrets: CredentialRow["secrets"],
	thing: GrokId,
	login: ReturnType<typeof LoginValue.at>,
	provider: Provider,
): CredentialRow {
	return {
		host,
		secrets,
		models: async () => chatModels(provider),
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
							current.token
								? { thing, ...current, method: "oauth" }
								: undefined,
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

export default defineFacet((host, self) => {
	registerImages(host);
	self.contribute(CredentialFlows, [
		piAiFlow(
			flow,
			{ oauth: messages.message("oauthLabel"), deviceCode: true },
			xaiProvider,
		),
	]);
	host.serve(Account, ({ thing }, local) => {
		const login = LoginValue.at(local, thing);
		const provider = local.writable<Provider | undefined>(undefined);
		local.open(
			async () => {
				provider.set(await xaiProvider());
			},
			() => {},
		);
		return {
			rows: modelRows(
				local,
				local.derive([provider], ([pi]) =>
					pi ? chatModels(pi).map(modelInfo) : [],
				),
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
			kind: GrokKind.name,
			definition: async (_provider, modelId) => {
				const model = chatModels(await xaiProvider()).find(
					(model) => model.id === modelId,
				);
				return model && modelDefinition(model);
			},
		},
	]);

	host.serve(
		GrokStatus,
		(_params, _principal, { session }) => ({
			inspect: async (_args, ctx) => {
				if (
					ctx.principal?.kind !== "worker" ||
					ctx.principal.session !== session
				) {
					throw forbidden(
						"Only the session worker can inspect Grok provider status",
					);
				}
				const key = callerKey(ctx.principal);
				const workspace = session as unknown as WorkspaceId;
				const [things, listed] = await Promise.all([
					ctx.get(Things, {}),
					ctx.get(ThingsList, {
						workspace,
						kind: GrokKind.name,
						from: "",
					}),
				]);
				const listWatch = await listed.list.watch(ctx);
				let rows;
				try {
					rows = [...listWatch.value.rows];
				} finally {
					await listWatch.stop();
				}

				const providers: GrokProviderStatus[] = [];
				for (const row of rows) {
					if (row.hidden || !row.available) continue;
					const answer = await things.answerOf(
						{ workspace, thing: row.thing, callerKey: key },
						ctx,
					);
					if (
						!answer ||
						answer.kind !== GrokKind.name ||
						!answer.ticks.includes("use")
					) {
						continue;
					}
					const held = await ctx.get(GrokKind.contract, {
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
					providers.push({
						thing: row.thing as GrokId,
						name: row.name,
						status: info.status,
						modelCount,
						promptCache: held.promptCache.value,
						hostedTools: ["web_search", "image_generation"],
					});
				}
				return { providers };
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("A session worker only"),
				),
		},
	);

	thingServer(host, GrokKind, {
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
			return {
				info: object.derive([login.value], ([current]): ModelProviderInfo => ({
					providerType: "xai" as ProviderTypeId,
					providerName: "Grok Tools",
					method: "oauth",
					status:
						current.token && !current.failedAt ? "signedIn" : "signInAgain",
					catalog: { kind: "listed" },
				})),
				models: object.list("models", account.rows).value,
				modelsRefreshedAt: object.derive([], () => ({ kind: "none" as const })),
				refreshModels: async () => {
					throw invalid("args", "Grok Tools uses the bundled model catalog");
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) =>
					setPromptCache(promptCache, change, ctx),
				authorize: async (_, ctx) => {
					const pi = await xaiProvider();
					const current = login.value.value;
					if (!current.token) throw signInAgain();
					return authorizeStored(
						{ thing, ...current, method: "oauth" },
						pi,
						credentialRow(runtime.value.host, secrets, thing, login, pi),
						ctx,
						ctx.abortSignal,
					);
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
