import { withTicks, type Context } from "@earendil-works/pi-roam/v1";
import {
	type ModelProvider,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	accountIdFromAuth,
	bearerToken,
	codexToolProviderHeaders,
} from "../shared/codex-http/auth.ts";
import { ChatGptCloudflareCookieStore } from "../shared/codex-http/cloudflare-cookies.ts";
import { resolveCodexApiProviderBaseUrl } from "../shared/codex-http/urls.ts";

const OPENAI_API_BASE_URL = "https://api.openai.com/v1";
const INTERNAL_HEADER_PREFIX = "x-howaboua-";

function copyCleanHeaders(
	target: Headers,
	source: Readonly<Record<string, string | null>> | undefined,
): void {
	if (!source) return;
	for (const [key, value] of Object.entries(source)) {
		if (value === null) continue;
		const lower = key.toLowerCase();
		if (lower.startsWith(INTERNAL_HEADER_PREFIX)) continue;
		if (
			lower === "authorization" ||
			lower === "chatgpt-account-id" ||
			lower === "content-type"
		)
			continue;
		target.set(key, value);
	}
}

function isCanonicalOpenAIUrl(url: string | undefined): boolean {
	return url === undefined || url.replace(/\/+$/, "") === OPENAI_API_BASE_URL;
}

function pickCodexProvider(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	callingProviderId: string | undefined,
): InterfaceHeld<typeof ModelProvider> | undefined {
	const isCodex = (item: InterfaceHeld<typeof ModelProvider>) =>
		item.ref.state.value.kind === "live" &&
		item.ref.info.value.providerType === "openai-codex" &&
		item.ref.info.value.method === "oauth";
	if (callingProviderId) {
		const current = held.find(
			(item) => item.thing === callingProviderId && isCodex(item),
		);
		if (current) return current;
	}
	return (
		held.find(
			(item) =>
				isCodex(item) && item.kind === "howaboua.openai-responses.provider",
		) ?? held.find((item) => isCodex(item))
	);
}

function pickOpenAIProvider(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	callingProviderId: string | undefined,
): InterfaceHeld<typeof ModelProvider> | undefined {
	const isOpenAIApiKey = (item: InterfaceHeld<typeof ModelProvider>) =>
		item.ref.state.value.kind === "live" &&
		item.ref.info.value.providerType === "openai" &&
		item.ref.info.value.method === "api_key";
	if (callingProviderId) {
		const current = held.find(
			(item) => item.thing === callingProviderId && isOpenAIApiKey(item),
		);
		if (current) return current;
	}
	return (
		held.find(
			(item) => isOpenAIApiKey(item) && item.kind === "pi.providers.openai",
		) ?? held.find((item) => isOpenAIApiKey(item))
	);
}

async function authorizeProvider(
	target: InterfaceHeld<typeof ModelProvider>,
	context: Parameters<
		NonNullable<InterfaceHeld<typeof ModelProvider>["ref"]["authorize"]>
	>[1],
): Promise<RequestAuth> {
	const use = withTicks(target.ref, "use");
	if (!use) {
		throw new Error(
			`Image generation provider ${target.ref.info.value.providerName} is no longer usable here.`,
		);
	}
	try {
		return await use.authorize({}, context);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (/needs-model/i.test(message)) {
			throw new Error(
				`Provider ${target.ref.info.value.providerName} uses a custom model configuration that cannot be authorized without a model id. Sign in with standard provider auth.`,
			);
		}
		throw new Error(
			`Failed to authorize ${target.ref.info.value.providerName}: ${message}`,
		);
	}
}

export function imageProviderReadiness(
	heldProviders: readonly InterfaceHeld<typeof ModelProvider>[],
	callingProviderId?: string,
): { codex: boolean; openai: boolean } {
	return {
		codex: Boolean(pickCodexProvider(heldProviders, callingProviderId)),
		openai: Boolean(pickOpenAIProvider(heldProviders, callingProviderId)),
	};
}

export function imageProvider() {
	const cookies = new Map<string, ChatGptCloudflareCookieStore>();
	return async (
		heldProviders: readonly InterfaceHeld<typeof ModelProvider>[],
		callingProviderId: string | undefined,
		openai: boolean,
		callId: string,
		context: Context,
	) => {
		if (openai) {
			const target = pickOpenAIProvider(heldProviders, callingProviderId);
			if (!target) {
				const codexReady = Boolean(
					pickCodexProvider(heldProviders, callingProviderId),
				);
				throw new Error(
					codexReady
						? 'OpenAI API credentials unavailable, though a Codex OAuth provider is connected. Request an override via pi__things__workspace__request({ kind: "howaboua.imagegen.settings", prefill: { input: { access: "codex" } } }) for human approval, or ask a person to connect an OpenAI API key provider. No Codex request sent.'
						: 'OpenAI API credentials unavailable. Ask a person to connect an OpenAI API key provider, or connect a Codex OAuth provider and request howaboua.imagegen.settings with { access: "codex" }. No Codex request sent.',
				);
			}
			const auth = await authorizeProvider(target, context);
			const apiKey = auth.auth.apiKey ?? bearerToken(auth.auth.headers);
			if (!apiKey) {
				throw new Error(
					"OpenAI Images requires an API key, not a ChatGPT subscription. No Codex request sent.",
				);
			}
			if (!isCanonicalOpenAIUrl(auth.auth.baseUrl)) {
				throw new Error(
					"OpenAI API access requires the canonical https://api.openai.com/v1 endpoint. No Codex request sent.",
				);
			}
			const headers = new Headers();
			headers.set("content-type", "application/json");
			headers.set("authorization", `Bearer ${apiKey}`);
			copyCleanHeaders(headers, auth.auth.headers);
			return { baseUrl: OPENAI_API_BASE_URL, headers };
		}
		const target = pickCodexProvider(heldProviders, callingProviderId);
		if (!target) {
			const openaiReady = Boolean(
				pickOpenAIProvider(heldProviders, callingProviderId),
			);
			throw new Error(
				openaiReady
					? 'Codex-compatible OAuth provider unavailable, though an OpenAI API key provider is connected. Request an override via pi__things__workspace__request({ kind: "howaboua.imagegen.settings", prefill: { input: { access: "openai" } } }) for human approval, or ask a person to connect a Codex OAuth provider. No OpenAI API request sent.'
					: 'Codex-compatible OAuth provider unavailable. Ask a person to connect a Codex-compatible OAuth provider, or connect an OpenAI API key provider and request howaboua.imagegen.settings with { access: "openai" }. No OpenAI API request sent.',
			);
		}
		const auth = await authorizeProvider(target, context);
		const token = auth.auth.apiKey ?? bearerToken(auth.auth.headers);
		if (!token) {
			throw new Error(
				"Codex OAuth token unavailable. Ask the user to check their Codex sign-in in Settings.",
			);
		}
		const accountId = accountIdFromAuth(token, auth.auth.headers);
		if (!accountId)
			throw new Error(
				"Codex account identity unavailable. Ask the user to check their Codex OAuth sign-in in Settings.",
			);
		const baseUrl = resolveCodexApiProviderBaseUrl(auth.auth.baseUrl);
		const key = JSON.stringify([target.thing, accountId, baseUrl]);
		const cookieStore = cookies.get(key) ?? new ChatGptCloudflareCookieStore();
		cookies.set(key, cookieStore);
		const headers = codexToolProviderHeaders({ token, accountId }, "unknown");
		headers.set("x-codex-image-turn-id", callId);
		copyCleanHeaders(headers, auth.auth.headers);
		return { baseUrl, headers, cookieStore };
	};
}
