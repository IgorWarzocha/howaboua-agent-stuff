// Server facet of howaboua.openai-responses (Howaboua Codex): native `pi.auth` OAuth/API-key flow + `authorizeStored`.

import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { UsageLine } from "./quota/preference.ts";
import { randomUUID } from "node:crypto";
import {
	allow,
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	callerKeyOf,
	constant,
	type Credential,
	defineFacet,
	deny,
	type EpochMs,
	forbidden,
	int,
	invalid,
	type JsonValue,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	str,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelInfo,
	type ModelProviderInfo,
	PromptCache,
	type ProviderTypeId,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import {
	callerKey,
	callerOf,
	loadProvider,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	CredentialFlows,
	CredentialSignIns,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	authorizeStored,
	CredentialChange,
	type CredentialRow,
	type StoredCredential,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	DEFAULT_OPENAI_OPTIONS,
	encodeFastHeader,
} from "./responses/request.ts";
import {
	CustomRoutes,
	CustomRoutesKind,
	FastModeKind,
	FastRules,
	NativeSignIn,
	OpenAIOptions,
	OpenAIResponsesId,
	OpenAIResponsesKind,
	ResponsesMode,
} from "./contract.ts";
import { CodexStatus, CodexStatusSnapshot } from "./status/contract.ts";
import { encodeKeepalive, KEEPALIVE_HEADER } from "./cache/plan.ts";
import { COMPACTION_HEADER, encodeCompaction } from "./compaction/policy.ts";
import { subscriptionModels } from "./responses/subscription-models.ts";
import {
	QuotaRegistry,
	QuotaRunner,
	serveQuota,
	runQuota,
	currentResets,
	keepResetChoice,
} from "./quota/server.ts";
import { latestModels } from "./latest-models.ts";
import { messages } from "./messages.ts";
import {
	openaiResponsesPlugin,
	type RoamContext,
	type RoamFacetHost,
	type RoamSelf,
} from "./plugin.ts";
import { authorizeNative } from "./native-sign-in.ts";
import { changeFast, isSubscription } from "./settings/fast-rules.ts";

const NativeSource = openaiResponsesPlugin.thingValue(
	OpenAIResponsesKind,
	"native-sign-in",
	{
		version: 1,
		schema: nullable(NativeSignIn),
		empty: null,
	},
);
const FLOW = flowOf(OpenAIResponsesKind);

const defaultRoutes: CustomRoutes = {
	rules: [],
	proxyResponsesLite: false,
	verbosity: DEFAULT_OPENAI_OPTIONS.verbosity,
	fast: DEFAULT_OPENAI_OPTIONS.fast,
};
const RouteSettings = openaiResponsesPlugin.thingValue(
	CustomRoutesKind,
	"custom-routes-config",
	{
		version: 1,
		schema: CustomRoutes,
		empty: defaultRoutes,
	},
);

function serveCustomRoutes(host: RoamFacetHost) {
	thingServer(host, CustomRoutesKind, {
		values: [RouteSettings],
		making: async ({ thing }, ctx) => {
			await RouteSettings.start(thing, defaultRoutes, ctx);
		},
		implement: ({ thing, self }) => {
			const settings = RouteSettings.at(self, thing);
			return {
				rules: () => self.derive([settings.value], ([s]) => s.rules),
				proxyResponsesLite: () =>
					self.derive([settings.value], ([s]) => s.proxyResponsesLite),
				verbosity: () => self.derive([settings.value], ([s]) => s.verbosity),
				fast: () => self.derive([settings.value], ([s]) => s.fast),
				setRule: async ({ provider, model, enabled }, ctx) => {
					if (!provider.trim() || !model.trim())
						throw new Error("Choose a provider and model");
					await settings.update((draft) => {
						draft.rules = draft.rules.filter(
							(r) => r.provider !== provider || r.model !== model,
						);
						if (enabled !== null)
							draft.rules.push({ provider, model, enabled });
						return draft;
					}, ctx);
					return settings.value.value.rules;
				},
				setProxyResponsesLite: async ({ enabled }, ctx) => {
					await settings.update(
						(draft) => ({ ...draft, proxyResponsesLite: enabled }),
						ctx,
					);
					return enabled;
				},
				setVerbosity: async ({ verbosity }, ctx) => {
					await settings.update((draft) => ({ ...draft, verbosity }), ctx);
					return verbosity;
				},
				setFast: async ({ family, tier }, ctx) => {
					await settings.update(
						(draft) => ({ ...draft, fast: { ...draft.fast, [family]: tier } }),
						ctx,
					);
					return settings.value.value.fast;
				},
			};
		},
	});
}

const FastSettings = openaiResponsesPlugin.thingValue(
	FastModeKind,
	"fast-rules",
	{
		version: 1,
		schema: FastRules,
		empty: [],
	},
);

async function checkFastProvider(
	workspace: WorkspaceId,
	thing: OpenAIResponsesId,
	caller: Caller,
	ctx: RoamContext,
) {
	const things = await ctx.get(Things, {});
	const answer = await things.answerOf(
		{ workspace, thing, callerKey: callerKeyOf(caller) },
		ctx,
	);
	if (
		answer?.kind !== OpenAIResponsesKind.name ||
		!answer.ticks.includes("edit")
	)
		throw forbidden("Fast mode needs Edit on the Codex account.");
	const { info } = await ctx.get(OpenAIResponsesKind.contract, {
		workspace,
		thing,
	});
	if (!isSubscription(info.value))
		throw invalid("args", "Choose a signed-in Codex subscription.");
}

function serveFastMode(host: RoamFacetHost) {
	thingServer(host, FastModeKind, {
		values: [FastSettings],
		making: async ({ thing, workspace, input, by }, ctx) => {
			for (const provider of new Set(input.rules.map((rule) => rule.provider)))
				await checkFastProvider(workspace, provider, callerOf(by), ctx);
			await FastSettings.start(thing, input.rules.reduce(changeFast, []), ctx);
		},
		implement: ({ thing, workspace, caller, self }) => {
			const settings = FastSettings.at(self, thing);
			return {
				rules: () => settings.value,
				setFast: async (change, ctx) => {
					// A rule can still be removed after its account goes away.
					if (change.tier !== null)
						await checkFastProvider(workspace, change.provider, caller, ctx);
					let written: FastRules = [];
					await settings.update((rules) => {
						written = changeFast(rules, change);
						return written;
					}, ctx);
					return written;
				},
			};
		},
	});
}

const StoredConfig = openaiResponsesPlugin.thingValue(
	OpenAIResponsesKind,
	"config",
	{
		version: 2,
		schema: obj({
			secretToken: str(),
			method: oneOf("oauth", "api_key"),
			mode: ResponsesMode,
			subagentHeaders: bool(),
			failedAt: int(),
			holder: str(),
		}),
		empty: {
			secretToken: "",
			method: "oauth",
			mode: "codex",
			subagentHeaders: true,
			failedAt: 0,
			holder: "",
		},
	},
);

const RefreshSettlement = openaiResponsesPlugin.local("refresh-settlement", {
	version: 1,
	params: { thing: str<OpenAIResponsesId>() },
	members: {
		settle: method(obj({ token: str(), change: CredentialChange }), bool()),
	},
});

const PromptCacheValue = openaiResponsesPlugin.thingValue(
	OpenAIResponsesKind,
	"prompt-cache",
	{
		version: 1,
		schema: PromptCache,
		empty: DEFAULT_PROMPT_CACHE,
	},
);

const OptionsValue = openaiResponsesPlugin.thingValue(
	OpenAIResponsesKind,
	"options",
	{
		version: 6,
		schema: OpenAIOptions,
		empty: DEFAULT_OPENAI_OPTIONS,
		migrate(old, from) {
			if (
				![1, 2, 3, 4, 5].includes(from) ||
				!old ||
				typeof old !== "object" ||
				Array.isArray(old)
			)
				throw new Error("Invalid Codex options migration");
			return {
				...DEFAULT_OPENAI_OPTIONS,
				...old,
				...(from < 3 ? { cacheDiagnostics: "off" as const } : {}),
			};
		},
	},
);

/** Holders of provider versions 1 and 2 know Daybreak only as on or off. */
const BEFORE_AUTOMATIC_DAYBREAK = {
	state: {
		options: (current: OpenAIOptions) => ({
			...current,
			daybreak: current.daybreak === true,
		}),
	},
	methods: {
		setDaybreak: {
			args: (old: { enabled: boolean }) => old,
			result: (current: boolean | null) => current === true,
		},
	},
};

const ModelList = openaiResponsesPlugin.thingValue(
	OpenAIResponsesKind,
	"model-list",
	{
		version: 1,
		schema: obj({ latestOnly: bool() }),
		empty: { latestOnly: false },
	},
);

const OpenAIModelsOffered = openaiResponsesPlugin.local("models-offered", {
	version: 1,
	params: { provider: str<OpenAIResponsesId>() },
	members: {
		rows: ModelRows,
		setMode: method(obj({ mode: ResponsesMode })),
	},
});

const NO_MODELS: ModelInfo[] = [];
const encoder = new TextEncoder();

function stockIdForMode(mode: ResponsesMode): "openai-codex" | "openai" {
	return mode === "codex" ? "openai-codex" : "openai";
}

function methodOfCredential(credential: unknown): "oauth" | "api_key" {
	return credential &&
		typeof credential === "object" &&
		(credential as { type?: unknown }).type === "oauth"
		? "oauth"
		: "api_key";
}

async function adoptAndSave(
	thing: ThingId,
	by: { readonly kind: string; readonly person?: string },
	attempt: AttemptId,
	ctx: RoamContext,
): Promise<{
	secretToken: string;
	method: "oauth" | "api_key";
	mode: ResponsesMode;
}> {
	if (by.kind !== "person" || !by.person) {
		throw invalid("args", messages.message("personRequired").key, {
			message: messages.message("personRequired"),
		});
	}
	const signIns = await ctx.get(CredentialSignIns, {
		person: by.person as never,
	});
	const adopted = await signIns.adopt(
		{ attempt, flow: FLOW, thing: null },
		ctx,
	);
	const method = methodOfCredential(adopted.credential);
	const mode: ResponsesMode = method === "oauth" ? "codex" : "direct";
	const secrets = await ctx.get(Secrets, {});
	const value = encoder.encode(JSON.stringify(adopted.credential));
	const secretToken = await secrets.put({ thing, value }, ctx);
	return { secretToken, method, mode };
}

function providerAccess(objSelf: RoamSelf, thing: OpenAIResponsesId) {
	const config = StoredConfig.at(objSelf, thing);
	const options = OptionsValue.at(objSelf, thing);
	const runtime = objSelf.registry(ServerRuntime);
	const secrets = objSelf.get(Secrets, {});
	const authorizeStoredLogin = async (ctx: RoamContext) => {
		const cfg = config.value.value;
		if (!cfg.secretToken)
			throw invalid("args", messages.message("signInAgain").key);
		const pi = await loadProvider(stockIdForMode(cfg.mode));
		if (!pi)
			throw new Error(
				`howaboua.openai-responses: missing pi-ai provider ${stockIdForMode(cfg.mode)}`,
			);
		const row: CredentialRow = {
			secrets,
			host: runtime.value.host,
			async step<T>(
				decide: (current: StoredCredential | undefined) => {
					readonly answer: T;
					readonly change?: CredentialChange;
				},
				context: Parameters<CredentialRow["step"]>[1],
			) {
				let answer!: T;
				await row.host.root(
					(stepCtx) =>
						config.update((draft) => {
							const decision = decide({
								thing,
								token: draft.secretToken,
								method: draft.method,
								failedAt: draft.failedAt as EpochMs,
								holder: draft.holder,
							});
							answer = decision.answer;
							if (decision.change) {
								if (decision.change.method !== undefined)
									draft.method = decision.change.method;
								if (decision.change.holder !== undefined)
									draft.holder = decision.change.holder;
								if (decision.change.failedAt !== undefined)
									draft.failedAt = decision.change.failedAt;
							}
							return draft;
						}, stepCtx),
					context,
				);
				return answer;
			},
			settleLater: (token, change) =>
				row.host.root(
					async (background) =>
						(await background.get(RefreshSettlement, { thing })).settle(
							{ token, change },
							background,
						),
					BACKGROUND_CONTEXT,
				),
			models: async () =>
				cfg.mode === "codex" ? subscriptionModels(pi) : pi.getModels(),
		};
		return authorizeStored(
			{
				thing,
				token: cfg.secretToken,
				method: cfg.method,
				failedAt: cfg.failedAt as EpochMs,
				holder: cfg.holder,
			},
			pi,
			row,
			ctx,
		);
	};
	const authorize = async (
		ctx: RoamContext,
		linked?: () => Promise<RequestAuth>,
	) => {
		const cfg = config.value.value;
		const res = await (linked ? linked() : authorizeStoredLogin(ctx));
		const opts = options.value.value;
		return {
			...res,
			auth: {
				...res.auth,
				headers: {
					...res.auth.headers,
					"x-howaboua-openai-mode": cfg.mode,
					...(cfg.mode === "direct" || cfg.method === "oauth"
						? { "x-howaboua-openai-provider": thing }
						: {}),
					"x-howaboua-openai-diagnostics": opts.cacheDiagnostics,
					"x-howaboua-openai-daybreak":
						opts.daybreak === null
							? "auto"
							: opts.daybreak && cfg.mode === "codex"
								? "1"
								: "0",
					"x-howaboua-openai-subagent": cfg.subagentHeaders ? "1" : "0",
					"x-howaboua-openai-verbosity": opts.verbosity,
					"x-howaboua-openai-verbosity-scope": opts.verbosityScope,
					"x-howaboua-openai-fast": encodeFastHeader(opts.fast),
					"x-howaboua-openai-codex-features": opts.codexFeatures ? "1" : "0",
					[KEEPALIVE_HEADER]: encodeKeepalive(opts.keepalive),
					[COMPACTION_HEADER]: encodeCompaction(opts.compaction),
					"x-howaboua-openai-responses-lite": opts.proxyResponsesLite
						? "1"
						: "0",
				},
			},
		};
	};

	return { config, options, authorize };
}
const CodexStatusReader = openaiResponsesPlugin.local("codex-status-reader", {
	version: 1,
	params: { thing: OpenAIResponsesId },
	members: {
		read: method(obj({ refreshQuota: opt(bool()) }), CodexStatusSnapshot),
	},
});

function serveCodexStatus(host: RoamFacetHost) {
	host.serve(CodexStatusReader, ({ thing }, localSelf) => {
		const source = NativeSource.at(localSelf, thing).value;
		const config = StoredConfig.at(localSelf, thing).value;
		const options = OptionsValue.at(localSelf, thing).value;
		const registry = localSelf.get(QuotaRegistry, {});
		const runner = localSelf.get(QuotaRunner, { thing });
		return {
			read: async ({ refreshQuota }, ctx) => {
				const cfg = config.value;
				const native = source.value;
				const resets = currentResets(thing, cfg, registry.settings.value);
				const isDirectSubscription =
					native === null &&
					cfg.mode === "codex" &&
					cfg.method === "oauth" &&
					Boolean(cfg.secretToken) &&
					cfg.failedAt === 0;
				const quota =
					refreshQuota === true && isDirectSubscription
						? await runner.refresh({}, ctx)
						: await runner.cached({}, ctx);
				return {
					mode: cfg.mode,
					status:
						native || (cfg.secretToken && cfg.failedAt === 0)
							? ("signedIn" as const)
							: ("signInAgain" as const),
					linked: native !== null,
					options: options.value,
					resets: { enabled: resets.enabled, minutes: resets.minutes },
					quota,
				};
			},
		};
	});

	host.serve(
		CodexStatus,
		(_params, principal, { session }, localSelf) => {
			const runtime = localSelf.registry(ServerRuntime);
			return {
				inspect: ({ provider, refreshQuota }, ctx) =>
					runtime.value.host.root(async (rootCtx) => {
						const things = await rootCtx.get(Things, {});
						const answer = await things.answerOf(
							{
								workspace: session,
								thing: provider,
								callerKey: callerKey(principal),
							},
							rootCtx,
						);
						if (
							answer?.kind !== OpenAIResponsesKind.name ||
							!answer.ticks.includes("route")
						) {
							throw forbidden(
								"This session does not have access to that Codex provider.",
							);
						}
						const reader = await rootCtx.get(CodexStatusReader, {
							thing: provider,
						});
						return reader.read(
							refreshQuota !== undefined ? { refreshQuota } : {},
							rootCtx,
						);
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("A session's own worker only"),
				),
		},
	);
}

export default defineFacet((host, self) => {
	serveFastMode(host);
	serveCustomRoutes(host);
	serveQuota(host);
	serveCodexStatus(host);
	host.serve(QuotaRunner, ({ thing }, localSelf) => {
		const { config, authorize } = providerAccess(localSelf, thing);
		return runQuota(
			localSelf,
			thing,
			config.value,
			async (ctx) => (await authorize(ctx)).auth.apiKey,
		);
	});
	host.serve(RefreshSettlement, ({ thing }, localSelf) => {
		const config = StoredConfig.at(localSelf, thing);
		return {
			settle: async ({ token, change }, ctx) => {
				let matched = false;
				await config.update((draft) => {
					matched = draft.secretToken === token;
					if (matched) {
						if (change.method !== undefined) draft.method = change.method;
						if (change.holder !== undefined) draft.holder = change.holder;
						if (change.failedAt !== undefined) draft.failedAt = change.failedAt;
					}
					return draft;
				}, ctx);
				return matched;
			},
		};
	});
	const modeByThing = new Map<string, ResponsesMode>();
	const deviceId = randomUUID();

	host.serve(OpenAIModelsOffered, ({ provider }, localSelf) => {
		const stockModels = localSelf.writable<ModelInfo[]>(NO_MODELS);
		const load = async (mode: ResponsesMode) => {
			modeByThing.set(provider, mode);
			const stock = await loadProvider(stockIdForMode(mode));
			const models =
				stock && mode === "codex"
					? subscriptionModels(stock)
					: stock?.getModels();
			stockModels.set((models ?? []).map((m) => modelInfo(m)));
		};
		localSelf.open(
			() => load(modeByThing.get(provider) ?? "codex"),
			() => {},
		);
		return {
			rows: modelRows(
				localSelf,
				localSelf.derive(
					[stockModels, ModelList.at(localSelf, provider).value],
					([list, { latestOnly }]) => (latestOnly ? latestModels(list) : list),
				),
			),
			setMode: async ({ mode }) => {
				await load(mode);
				return null;
			},
		};
	});

	self.contribute(Preferences, [UsageLine]);
	self.contribute(CredentialFlows, [
		{
			flow: FLOW,
			failures: "pi-ai",
			methods: [
				{
					method: "oauth",
					label: messages.message("oauthLabel"),
					browser: true,
				},
				{ method: "api_key", label: messages.message("apiKeyLabel") },
			],
			run: async (interaction, { method }) => {
				interaction.signal.throwIfAborted();
				let credential: Credential;
				if (method === "oauth") {
					const codex = await loadProvider("openai-codex");
					if (!codex?.auth.oauth)
						throw new Error(
							"howaboua.openai-responses: openai-codex OAuth unavailable",
						);
					interaction.signal.throwIfAborted();
					credential = await codex.auth.oauth.login(interaction, {
						getDeviceId: () => deviceId,
					});
				} else if (method === "api_key") {
					const openai = await loadProvider("openai");
					if (!openai?.auth.apiKey?.login)
						throw new Error(
							"howaboua.openai-responses: openai API key login unavailable",
						);
					interaction.signal.throwIfAborted();
					credential = await openai.auth.apiKey.login(interaction);
				} else {
					throw new Error(
						`howaboua.openai-responses: unsupported sign-in method ${method}`,
					);
				}
				return credential as unknown as JsonValue;
			},
		},
	]);

	self.contribute(ModelDefinitions, [
		{
			kind: OpenAIResponsesKind.name,
			definition: async (provider, modelId) => {
				const primary = stockIdForMode(modeByThing.get(provider) ?? "codex");
				const fallback = primary === "openai-codex" ? "openai" : "openai-codex";
				const stock = await loadProvider(primary);
				const models =
					stock && primary === "openai-codex"
						? subscriptionModels(stock)
						: stock?.getModels();
				const found = models?.find((m) => m.id === modelId);
				if (found) return modelDefinition(found);
				const other = await loadProvider(fallback);
				const otherFound = other?.getModels().find((m) => m.id === modelId);
				return otherFound ? modelDefinition(otherFound) : undefined;
			},
		},
	]);

	thingServer(host, OpenAIResponsesKind, {
		accepts: { 1: BEFORE_AUTOMATIC_DAYBREAK, 2: BEFORE_AUTOMATIC_DAYBREAK },
		policy: { restrict: {} },
		values: [
			StoredConfig,
			PromptCacheValue,
			OptionsValue,
			NativeSource,
			ModelList,
		],
		making: async ({ thing, input, by }, ctx) => {
			if ("native" in input && "attempt" in input)
				throw invalid("args", "Choose one sign-in.");
			const native = "native" in input ? input.native : null;
			const saved =
				"attempt" in input
					? await adoptAndSave(thing, by, input.attempt, ctx)
					: {
							secretToken: "",
							method: "oauth" as const,
							mode: input.native.mode,
						};
			await NativeSource.start(thing, native, ctx);
			modeByThing.set(thing, saved.mode);
			await StoredConfig.start(
				thing,
				{
					secretToken: saved.secretToken,
					method: saved.method,
					mode: saved.mode,
					subagentHeaders: true,
					failedAt: 0,
					holder: "",
				},
				ctx,
			);
			await PromptCacheValue.start(thing, DEFAULT_PROMPT_CACHE, ctx);
			await OptionsValue.start(
				thing,
				native?.mode === "direct"
					? { ...DEFAULT_OPENAI_OPTIONS, codexFeatures: true }
					: DEFAULT_OPENAI_OPTIONS,
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			modeByThing.delete(thing);
			await (await ctx.get(QuotaRegistry, {})).remove({ thing }, ctx);
			const secrets = await ctx.get(Secrets, {});
			await secrets.keepOnly({ thing, tokens: [] }, ctx);
		},
		implement: ({ thing, workspace, caller, self: objSelf }) => {
			const source = NativeSource.at(objSelf, thing).value;
			const { config, options, authorize } = providerAccess(objSelf, thing);
			const promptCache = PromptCacheValue.at(objSelf, thing);
			const modelList = ModelList.at(objSelf, thing);
			const registry = objSelf.get(QuotaRegistry, {});
			const runner = objSelf.get(QuotaRunner, { thing });
			const offered = objSelf.get(OpenAIModelsOffered, { provider: thing });
			objSelf.open(
				(ctx) => offered.setMode({ mode: config.value.value.mode }, ctx),
				() => {},
			);
			objSelf.onLive((ctx) =>
				keepResetChoice(thing, config.value.value, registry, ctx),
			);
			return {
				resets: () =>
					objSelf.derive([config.value, registry.settings], ([cfg, settings]) =>
						currentResets(thing, cfg, settings),
					),
				setResets: (settings, ctx) => runner.configure(settings, ctx),
				refreshUsage: (_, ctx) => runner.refresh({}, ctx),
				setDiagnostics: async ({ level }, ctx) => {
					await options.update((draft) => {
						draft.cacheDiagnostics = level;
						return draft;
					}, ctx);
					return level;
				},
				nativeSignIn: () => source,
				info: objSelf.derive(
					[config.value, source],
					([cfg, native]): ModelProviderInfo => ({
						providerType: stockIdForMode(cfg.mode) as ProviderTypeId,
						providerName: cfg.mode === "codex" ? "Codex" : "API",
						method: cfg.method,
						status:
							native || (cfg.secretToken && cfg.failedAt === 0)
								? "signedIn"
								: "signInAgain",
						catalog: { kind: "listed" },
					}),
				),
				models: objSelf.list("models", offered.rows).value,
				modelsRefreshedAt: objSelf.derive([], () => ({
					kind: "none" as const,
				})),
				refreshModels: (_args, ctx) =>
					offered.setMode({ mode: config.value.value.mode }, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) =>
					setPromptCache(promptCache, change, ctx),
				mode: () => objSelf.derive([config.value], ([cfg]) => cfg.mode),
				subagentHeaders: () =>
					objSelf.derive([config.value], ([cfg]) => cfg.subagentHeaders),
				options: () => objSelf.derive([options.value], ([opts]) => opts),
				setMode: async ({ mode }, ctx) => {
					if (source.value)
						throw new Error("The linked provider determines the mode.");
					await config.update((draft) => {
						draft.mode = mode;
						return draft;
					}, ctx);
					await offered.setMode({ mode }, ctx);
					return mode;
				},
				latestModelsOnly: () =>
					objSelf.derive([modelList.value], ([list]) => list.latestOnly),
				setLatestModelsOnly: async ({ enabled }, ctx) => {
					await modelList.update(() => ({ latestOnly: enabled }), ctx);
					return enabled;
				},
				setDaybreak: async ({ enabled }, ctx) => {
					await options.update((draft) => {
						draft.daybreak = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setSubagentHeaders: async ({ enabled }, ctx) => {
					await config.update((draft) => {
						draft.subagentHeaders = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setVerbosity: async ({ verbosity }, ctx) => {
					await options.update((draft) => {
						draft.verbosity = verbosity;
						return draft;
					}, ctx);
					return verbosity;
				},
				setVerbosityScope: async ({ scope }, ctx) => {
					await options.update((draft) => {
						draft.verbosityScope = scope;
						return draft;
					}, ctx);
					return scope;
				},
				setFast: async ({ family, tier }, ctx) => {
					let next = options.value.value.fast;
					await options.update((draft) => {
						const updated = { ...draft.fast, [family]: tier };
						draft.fast = updated;
						next = updated;
						return draft;
					}, ctx);
					return next;
				},
				setCodexFeatures: async ({ enabled }, ctx) => {
					await options.update((draft) => {
						draft.codexFeatures = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setProxyResponsesLite: async ({ enabled }, ctx) => {
					await options.update((draft) => {
						draft.proxyResponsesLite = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setCompaction: async (compaction, ctx) => {
					await options.update((draft) => ({ ...draft, compaction }), ctx);
					return compaction;
				},
				setKeepalive: async (keepalive, ctx) => {
					await options.update((draft) => ({ ...draft, keepalive }), ctx);
					return keepalive;
				},
				authorize: (_args, ctx) => {
					const native = source.value;
					return authorize(
						ctx,
						native ? () => authorizeNative(native, workspace, ctx) : undefined,
					);
				},
				signInAgain: async ({ attempt }, ctx) => {
					if (source.value)
						throw new Error("Sign in again on the linked provider.");
					const saved = await adoptAndSave(thing, caller, attempt, ctx);
					let previous = "";
					await config.update((draft) => {
						previous = draft.secretToken;
						draft.secretToken = saved.secretToken;
						draft.method = saved.method;
						draft.mode = saved.mode;
						draft.failedAt = 0;
						draft.holder = "";
						return draft;
					}, ctx);
					if (previous)
						await (
							await ctx.get(Secrets, {})
						).remove({ thing, token: previous }, ctx);
					await keepResetChoice(thing, config.value.value, registry, ctx);
					await offered.setMode({ mode: saved.mode }, ctx);
					return null;
				},
			};
		},
	});
});
