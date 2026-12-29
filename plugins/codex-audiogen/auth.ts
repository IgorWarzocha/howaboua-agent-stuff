import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import { chatgptAccountId } from "./shared/codex-auth/account.ts";
import type { AudiogenAuth } from "./shared/types.ts";

export const ROAM_AUDIOGEN_LOGIN_MESSAGE =
	"A ChatGPT Codex OAuth sign-in is required. Check the provider in Settings.";

/** Passive non-secret check for whether a signed-in Codex OAuth provider is available. */
export function hasCodexAudioProvider(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
): boolean {
	return held.some(
		(item) =>
			item.granted.has("use") &&
			item.ref.state.value.kind === "live" &&
			item.ref.info.value.providerType === "openai-codex" &&
			item.ref.info.value.method === "oauth" &&
			item.ref.info.value.status === "signedIn",
	);
}

export async function authorizeCodex(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	api: ToolExecutionApi,
	context: Context,
): Promise<AudiogenAuth> {
	const current = (await api.agent(context)).model?.provider;
	const providers = held.filter(
		(item) =>
			item.granted.has("use") &&
			item.ref.state.value.kind === "live" &&
			item.ref.info.value.providerType === "openai-codex" &&
			item.ref.info.value.method === "oauth",
	);
	const target =
		providers.find((item) => item.thing === current) ??
		providers.find(
			(item) => item.kind === "howaboua.openai-responses.provider",
		) ??
		providers[0];
	const use = target && withTicks(target.ref, "use");
	if (!use) throw new Error("Connect an OpenAI Codex provider in Settings.");
	try {
		const { auth } = await use.authorize({}, context);
		if (
			auth.baseUrl &&
			!/^https:\/\/chatgpt\.com\/backend-api(?:\/codex)?\/*$/.test(auth.baseUrl)
		) {
			throw new Error();
		}
		const headers = Object.entries(auth.headers ?? {});
		const header = (name: string) =>
			headers.find(([key]) => key.toLowerCase() === name)?.[1];
		const bearer = header("authorization");
		const token =
			auth.apiKey ||
			(typeof bearer === "string"
				? bearer.match(/^Bearer\s+(.+)$/i)?.[1]
				: undefined);
		if (!token) throw new Error();
		const id = header("chatgpt-account-id");
		const accountId =
			typeof id === "string" && id ? id : chatgptAccountId(token);
		if (!accountId) throw new Error();
		return { token, accountId };
	} catch {
		context.abortSignal?.throwIfAborted();
		throw new Error(ROAM_AUDIOGEN_LOGIN_MESSAGE);
	}
}
