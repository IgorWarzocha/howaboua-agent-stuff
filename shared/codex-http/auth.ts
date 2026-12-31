import { arch, platform, release } from "node:os";
import { chatgptAccountId } from "../codex-auth/account.ts";
import { CODEX_CLIENT_VERSION } from "../codex-auth/version.ts";

type AuthHeaders = Readonly<Record<string, string | null>> | undefined;

export function headerValue(
	headers: AuthHeaders,
	name: string,
): string | undefined {
	if (!headers) return;
	const lower = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lower && value?.trim()) return value.trim();
	}
}

export function bearerToken(headers: AuthHeaders): string | undefined {
	return headerValue(headers, "authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
}

export function accountIdFromAuth(
	token: string,
	headers: AuthHeaders,
): string | undefined {
	return headerValue(headers, "chatgpt-account-id") ?? chatgptAccountId(token);
}

const CODEX_TOOL_ORIGINATOR = "codex_cli_rs";

export function codexToolProviderHeaders(provider: {
	token: string;
	accountId: string;
}): Headers {
	const headers = new Headers();
	headers.set("Authorization", "Bearer " + provider.token);
	headers.set("ChatGPT-Account-ID", provider.accountId);
	headers.set("originator", CODEX_TOOL_ORIGINATOR);
	headers.set("User-Agent", `pi (${platform()} ${release()}; ${arch()})`);
	headers.set("version", CODEX_CLIENT_VERSION);
	headers.set("content-type", "application/json");
	return headers;
}
