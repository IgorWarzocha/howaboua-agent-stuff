import { chatgptAccountId } from "../codex-auth/account.ts";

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

export function codexToolProviderHeaders(
	provider: { token: string; accountId: string },
	terminal = process.env["TERM_PROGRAM"]?.trim() ||
		process.env["TERM"]?.trim() ||
		"unknown",
): Headers {
	const headers = new Headers();
	headers.set("Authorization", "Bearer " + provider.token);
	headers.set("ChatGPT-Account-ID", provider.accountId);
	headers.set("originator", CODEX_TOOL_ORIGINATOR);
	headers.set("User-Agent", codexUserAgent(terminal));
	headers.set("version", "0.0.0");
	headers.set("content-type", "application/json");
	return headers;
}

function codexUserAgent(terminal: string): string {
	const platform =
		process.platform === "darwin"
			? "Mac OS"
			: process.platform === "win32"
				? "Windows"
				: process.platform === "linux"
					? "Linux"
					: process.platform;
	return (
		CODEX_TOOL_ORIGINATOR +
		"/0.0.0 (" +
		platform +
		" unknown; " +
		process.arch +
		") " +
		terminal
	);
}
