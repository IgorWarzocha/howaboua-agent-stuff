const DEFAULT_CODEX_BASE_URL = "https://chatgpt.com/backend-api";

export function providerUrl(input: string): URL {
	const url = URL.parse(input);
	if (
		!url ||
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.href.includes("?") ||
		url.href.includes("#")
	)
		throw new Error(
			"Invalid Codex provider URL: expected HTTPS without credentials, query or fragment",
		);
	return url;
}

export function resolveCodexApiProviderBaseUrl(
	modelBaseUrl: string | undefined,
): string {
	const url = providerUrl(modelBaseUrl?.trim() || DEFAULT_CODEX_BASE_URL);
	let path = url.pathname.replace(/\/+$/, "");
	if (!path) path = "/api/codex";
	else if (path.endsWith("/codex/responses"))
		path = path.slice(0, -"/responses".length);
	else if (path.endsWith("/backend-api") || path.endsWith("/api"))
		path += "/codex";
	url.pathname = path;
	return url.href;
}

export function resolveCodexSearchUrl(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, "");
	if (base.endsWith("/alpha/search")) return base;
	return base.replace(/\/responses$/, "") + "/alpha/search";
}
