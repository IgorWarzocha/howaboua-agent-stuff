import {
	accountIdFromAuth,
	bearerToken,
	headerValue,
} from "../codex-http/auth.ts";
import { isCodexToolRoute, type CodexToolRouteConfig } from "./config.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	codexLoginDiagnostic,
	codexProviderFailure,
} from "./auth-diagnostics.ts";
import {
	type AllowConfiguredCodexToolProvider,
	type CodexToolProvider,
	OPENAI_CODEX_PROVIDER,
} from "./types.ts";
import {
	resolveCodexApiProviderBaseUrl,
	providerUrl,
	resolveCodexSearchUrl,
} from "../codex-http/urls.ts";

type Model = NonNullable<ExtensionContext["model"]>;
const PREFERRED_MODELS = [
	"gpt-5.6-luna",
	"gpt-5.6-terra",
	"gpt-5.6-sol",
	"gpt-5.5",
	"gpt-5.4-mini",
];

function isOpenAICodexModel(model: ExtensionContext["model"]): boolean {
	return (model?.provider ?? "").trim().toLowerCase() === OPENAI_CODEX_PROVIDER;
}

function isCodexTransportModel(
	model: ExtensionContext["model"],
	isConfiguredCodexTransport?: AllowConfiguredCodexToolProvider,
): boolean {
	return Boolean(
		model &&
		(isOpenAICodexModel(model) ||
			(model.api ?? "").trim().toLowerCase() === "openai-codex-responses" ||
			isConfiguredCodexTransport?.(model)),
	);
}

function isResponsesModel(model: ExtensionContext["model"]): boolean {
	return Boolean(model?.api?.includes("responses"));
}

function resolveOpenAICodexAuthModel(ctx: ExtensionContext): Model | undefined {
	const registry = ctx.modelRegistry;
	const usable = (model: ExtensionContext["model"]): model is Model =>
		isOpenAICodexModel(model) && isResponsesModel(model);
	const currentId = ctx.model?.id;
	const direct = currentId
		? registry.find(OPENAI_CODEX_PROVIDER, currentId)
		: undefined;
	if (usable(direct)) return direct;
	const preferred = PREFERRED_MODELS.map((id) =>
		registry.find(OPENAI_CODEX_PROVIDER, id),
	).find(usable);
	if (preferred) return preferred;
	return registry.getAvailable().find(usable) ?? registry.getAll().find(usable);
}

export function resolveAuthModel(
	ctx: ExtensionContext,
	allowConfiguredProvider?: AllowConfiguredCodexToolProvider,
	isConfiguredCodexTransport?: AllowConfiguredCodexToolProvider,
): Model {
	if (
		ctx.model &&
		(isConfiguredCodexTransport?.(ctx.model) ||
			(isResponsesModel(ctx.model) &&
				(isCodexTransportModel(ctx.model) ||
					allowConfiguredProvider?.(ctx.model))))
	)
		return ctx.model;
	const fallback = resolveOpenAICodexAuthModel(ctx);
	if (fallback) return fallback;
	throw new Error(codexLoginDiagnostic());
}

async function resolveCodexToolProvider(
	ctx: ExtensionContext,
	allowConfiguredProvider?: AllowConfiguredCodexToolProvider,
	isConfiguredCodexTransport?: AllowConfiguredCodexToolProvider,
): Promise<CodexToolProvider> {
	const model = resolveAuthModel(
		ctx,
		allowConfiguredProvider,
		isConfiguredCodexTransport,
	);
	const auth = await ctx.modelRegistry
		.getApiKeyAndHeaders(model)
		.catch((error) => {
			throw codexProviderFailure(error, isOpenAICodexModel(model));
		});
	if (!auth.ok) {
		throw codexProviderFailure(
			new Error(auth.error),
			isOpenAICodexModel(model),
		);
	}
	const resolvedBaseUrl = auth.baseUrl ?? model.baseUrl;
	const codexTransport = isCodexTransportModel(
		model,
		isConfiguredCodexTransport,
	);
	const authorization = bearerToken(auth.headers);
	const token = codexTransport
		? (auth.apiKey ?? authorization)
		: (authorization ?? auth.apiKey);
	if (!token)
		throw new Error(
			isOpenAICodexModel(model)
				? codexLoginDiagnostic()
				: "Provider auth unavailable. Ask the user to check access for the configured provider.",
		);
	if (!codexTransport && !resolvedBaseUrl?.trim())
		throw new Error("Configured Responses provider has no base URL");
	const baseUrl = codexTransport
		? resolveCodexApiProviderBaseUrl(resolvedBaseUrl)
		: providerUrl(resolvedBaseUrl).href.replace(/\/+$/, "");
	const responsesUrl = baseUrl.endsWith("/responses")
		? baseUrl
		: baseUrl + "/responses";
	const accountId = codexTransport
		? accountIdFromAuth(token, auth.headers)
		: (headerValue(auth.headers, "chatgpt-account-id") ?? "");
	if (accountId === undefined)
		throw new Error(
			isOpenAICodexModel(model)
				? codexLoginDiagnostic(true)
				: "Account identity unavailable. Ask the user to check configured provider access.",
		);
	return {
		authProvider: model.provider,
		route: codexTransport ? "openai-codex" : "configured-responses",
		baseUrl,
		responsesUrl,
		searchUrl: resolveCodexSearchUrl(responsesUrl),
		model: model.id,
		token,
		accountId,
	};
}

export async function resolveProvider(
	ctx: ExtensionContext,
	options: {
		allowConfiguredProvider?: AllowConfiguredCodexToolProvider;
		resolveProvider?: (
			ctx: ExtensionContext,
		) => Promise<CodexToolProvider | undefined>;
	},
	config: CodexToolRouteConfig,
) {
	const isConfiguredCodexTransport = (model: ExtensionContext["model"]) =>
		isCodexToolRoute(config, model);
	if (!isConfiguredCodexTransport(ctx.model) && options.resolveProvider) {
		try {
			const hosted = await options.resolveProvider(ctx);
			if (hosted) return hosted;
		} catch (error) {
			const legacy =
				ctx.model?.provider === OPENAI_CODEX_PROVIDER ||
				!(
					ctx.model?.api === "openai-codex-responses" ||
					options.allowConfiguredProvider?.(ctx.model)
				);
			throw codexProviderFailure(error, legacy);
		}
	}
	return resolveCodexToolProvider(
		ctx,
		options.allowConfiguredProvider,
		isConfiguredCodexTransport,
	);
}
