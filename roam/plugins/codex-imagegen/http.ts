// Bounded HTTP client using Node 26 native fetch, manual redirects, and scoped Cloudflare cookies.

const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 10;

interface StoredCookie {
	name: string;
	value: string;
	domain: string;
	hostOnly: boolean;
	path: string;
	expiresAt?: number;
}

const EXACT_HOSTS = new Set([
	"chatgpt.com",
	"chat.openai.com",
	"chatgpt-staging.com",
]);
const EXACT_COOKIE_NAMES = new Set([
	"__cf_bm",
	"__cflb",
	"__cfruid",
	"__cfseq",
	"__cfwaitingroom",
	"_cfuvid",
	"cf_clearance",
	"cf_ob_info",
	"cf_use_ob",
]);

function isChatGptHost(host: string): boolean {
	const normalized = host.toLowerCase();
	return (
		EXACT_HOSTS.has(normalized) ||
		normalized.endsWith(".chatgpt.com") ||
		normalized.endsWith(".chatgpt-staging.com")
	);
}

function isChatGptCookieUrl(url: URL): boolean {
	return url.protocol === "https:" && isChatGptHost(url.hostname);
}

function isAllowedCookieName(name: string): boolean {
	return EXACT_COOKIE_NAMES.has(name) || name.startsWith("cf_chl_");
}

function isAllowedCookieDomain(domain: string): boolean {
	return domain === "openai.com" || isChatGptHost(domain);
}

function domainMatches(host: string, domain: string): boolean {
	return host === domain || host.endsWith(`.${domain}`);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
	return (
		requestPath === cookiePath ||
		requestPath.startsWith(
			cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`,
		)
	);
}

export class ChatGptCloudflareCookieStore {
	readonly #cookies = new Map<string, StoredCookie>();

	requestHeader(url: URL): string | undefined {
		if (!isChatGptCookieUrl(url)) return undefined;
		const now = Date.now();
		const matches: StoredCookie[] = [];
		for (const [key, cookie] of this.#cookies) {
			if (cookie.expiresAt !== undefined && cookie.expiresAt <= now) {
				this.#cookies.delete(key);
				continue;
			}
			if (
				(cookie.hostOnly
					? url.hostname === cookie.domain
					: domainMatches(url.hostname, cookie.domain)) &&
				pathMatches(url.pathname, cookie.path)
			) {
				matches.push(cookie);
			}
		}
		matches.sort((left, right) => right.path.length - left.path.length);
		return matches.length
			? matches.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ")
			: undefined;
	}

	storeResponse(url: URL, setCookieHeaders: readonly string[]): void {
		if (!isChatGptCookieUrl(url)) return;
		for (const header of setCookieHeaders) this.#storeCookie(url, header);
	}

	#storeCookie(url: URL, header: string): void {
		const parts = header.split(";");
		const pair = parts.shift()?.trim();
		const separator = pair?.indexOf("=") ?? -1;
		if (!pair || separator <= 0) return;
		const name = pair.slice(0, separator).trim();
		if (!isAllowedCookieName(name)) return;
		const value = pair.slice(separator + 1).trim();
		let domain = url.hostname;
		let hostOnly = true;
		let path = "/";
		let expiresAt: number | undefined;
		for (const part of parts) {
			const [rawName, ...rawValue] = part.trim().split("=");
			const attribute = rawName?.toLowerCase();
			const attributeValue = rawValue.join("=").trim();
			if (attribute === "domain" && attributeValue) {
				const candidate = attributeValue.replace(/^\./, "").toLowerCase();
				if (
					!isAllowedCookieDomain(candidate) ||
					!domainMatches(url.hostname, candidate)
				)
					return;
				domain = candidate;
				hostOnly = false;
			} else if (attribute === "path" && attributeValue.startsWith("/")) {
				path = attributeValue;
			} else if (attribute === "max-age" && /^-?\d+$/.test(attributeValue)) {
				expiresAt = Date.now() + Number(attributeValue) * 1000;
			} else if (attribute === "expires" && attributeValue) {
				const parsed = Date.parse(attributeValue);
				if (Number.isFinite(parsed)) expiresAt = parsed;
			}
		}
		const key = [domain, path, name, hostOnly ? "host" : "domain"].join("\n");
		if (!value || (expiresAt !== undefined && expiresAt <= Date.now())) {
			this.#cookies.delete(key);
			return;
		}
		this.#cookies.set(key, {
			name,
			value,
			domain,
			hostOnly,
			path,
			...(expiresAt !== undefined && { expiresAt }),
		});
	}
}

export interface ImagegenHttpResponse {
	status: number;
	statusText: string;
	headers: Headers;
	text: string;
}

function redirectLocation(
	status: number,
	location: string | null,
): string | undefined {
	return location &&
		(status === 301 ||
			status === 302 ||
			status === 303 ||
			status === 307 ||
			status === 308)
		? location
		: undefined;
}

async function readBoundedText(
	response: Response,
	maxBytes: number,
): Promise<string> {
	const contentLength = Number(response.headers.get("content-length"));
	if (Number.isFinite(contentLength) && contentLength > maxBytes) {
		await response.body?.cancel();
		throw new Error(`Image service response exceeded ${maxBytes} bytes`);
	}
	if (!response.body) return "";
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let total = 0;
	let text = "";
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			total += chunk.value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				throw new Error(`Image service response exceeded ${maxBytes} bytes`);
			}
			text += decoder.decode(chunk.value, { stream: true });
		}
		return text + decoder.decode();
	} finally {
		reader.releaseLock();
	}
}

export async function fetchImagegen(
	url: string,
	options: {
		method?: string;
		headers: Headers;
		body?: string;
		signal?: AbortSignal;
		maxResponseBytes?: number;
		cookieStore?: ChatGptCloudflareCookieStore;
	},
): Promise<ImagegenHttpResponse> {
	let currentUrl = new URL(url);
	let method = options.method;
	let body = options.body;
	const baseHeaders = new Headers(options.headers);
	for (let redirects = 0; ; redirects += 1) {
		const chatGptRequest = isChatGptCookieUrl(currentUrl);
		const headers = new Headers(baseHeaders);
		const cookieHeader = options.cookieStore?.requestHeader(currentUrl);
		if (cookieHeader) headers.set("cookie", cookieHeader);
		const response = await fetch(currentUrl, {
			...(method ? { method } : {}),
			headers,
			...(body === undefined ? {} : { body }),
			...(options.signal ? { signal: options.signal } : {}),
			redirect: "manual",
		});
		if (chatGptRequest && options.cookieStore) {
			options.cookieStore.storeResponse(
				currentUrl,
				response.headers.getSetCookie(),
			);
		}
		const location = redirectLocation(
			response.status,
			response.headers.get("location"),
		);
		if (!location) {
			return {
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
				text: await readBoundedText(
					response,
					options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
				),
			};
		}
		if (redirects >= MAX_REDIRECTS) {
			await response.body?.cancel();
			throw new Error(`Image request exceeded ${MAX_REDIRECTS} redirects`);
		}
		const nextUrl = new URL(location, currentUrl);
		if (chatGptRequest && !isChatGptCookieUrl(nextUrl)) {
			await response.body?.cancel();
			throw new Error(
				`Image request refused redirect outside ChatGPT: ${nextUrl.origin}`,
			);
		}
		if (nextUrl.origin !== currentUrl.origin) {
			baseHeaders.delete("authorization");
			baseHeaders.delete("chatgpt-account-id");
			baseHeaders.delete("cookie");
			baseHeaders.delete("proxy-authorization");
			baseHeaders.delete("host");
		}
		if (
			(response.status === 303 &&
				method?.toUpperCase() !== "GET" &&
				method?.toUpperCase() !== "HEAD") ||
			((response.status === 301 || response.status === 302) &&
				method?.toUpperCase() === "POST")
		) {
			method = "GET";
			body = undefined;
			baseHeaders.delete("content-encoding");
			baseHeaders.delete("content-language");
			baseHeaders.delete("content-location");
			baseHeaders.delete("content-type");
			baseHeaders.delete("content-length");
		}
		await response.body?.cancel();
		currentUrl = nextUrl;
	}
}
