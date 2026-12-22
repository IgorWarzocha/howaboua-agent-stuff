import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { chatgptAccountId } from "./shared/codex-auth/account.ts";

export async function getSitesAuth(ctx: ExtensionContext) {
	const token = await ctx.modelRegistry.getApiKeyForProvider("openai-codex");
	const message =
		"Sites needs login. Ask the user to run /login openai-codex (legacy OpenAI Codex).";
	const accountId = token && chatgptAccountId(token);
	if (!token || !accountId) throw new Error(message);
	return { token, accountId };
}
