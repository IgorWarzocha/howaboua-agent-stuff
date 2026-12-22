// @ts-expect-error proxy-from-env ships no declarations.
import { getProxyForUrl } from "proxy-from-env";
import { fetch, ProxyAgent } from "undici";
import { ChatGptCloudflareCookieStore } from "../codex-http/cloudflare-cookies.ts";
import {
	type CodexToolHttpResponse,
	fetchCodexTool as request,
} from "../codex-http/http.ts";
import { providerUrl } from "../codex-http/urls.ts";

const cookies = new Map<string, ChatGptCloudflareCookieStore>();

function accountCookies(
	url: string,
	authProvider: string | undefined,
	headers: Headers,
) {
	const account = headers.get("chatgpt-account-id");
	if (!account || !authProvider) return;
	const key = JSON.stringify([authProvider, account, providerUrl(url).origin]);
	let jar = cookies.get(key);
	if (!jar) {
		jar = new ChatGptCloudflareCookieStore();
		cookies.set(key, jar);
	}
	return jar;
}

export async function fetchCodexTool(
	url: string,
	{
		authProvider,
		...options
	}: Omit<Parameters<typeof request>[1], "cookieStore" | "fetch"> & {
		authProvider: string | undefined;
	},
): Promise<CodexToolHttpResponse> {
	const dispatchers = new Map<string, ProxyAgent>();
	const cookieStore = accountCookies(url, authProvider, options.headers);
	try {
		return await request(url, {
			...options,
			...(cookieStore ? { cookieStore } : {}),
			fetch(current, init) {
				const proxy: string = getProxyForUrl(current.href);
				if (!proxy) return fetch(current, init);
				let dispatcher = dispatchers.get(proxy);
				if (!dispatcher) {
					dispatcher = new ProxyAgent(proxy);
					dispatchers.set(proxy, dispatcher);
				}
				return fetch(current, { ...init, dispatcher });
			},
		});
	} finally {
		await Promise.all([...dispatchers.values()].map((agent) => agent.close()));
	}
}
