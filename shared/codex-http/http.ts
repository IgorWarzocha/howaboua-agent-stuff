import {
	type ChatGptCloudflareCookieStore,
	isChatGptCookieUrl,
} from "./cloudflare-cookies.ts";
import { providerUrl } from "./urls.ts";

const MAX_REDIRECTS = 10;
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

// Native fetch on Roam, a route-aware proxy dispatcher on Pi.
type Hop = {
	method: string;
	headers: Headers;
	body?: string;
	signal?: AbortSignal;
	redirect: "manual";
};
type HttpResponse = {
	status: number;
	statusText: string;
	headers: Pick<Headers, "get" | "getSetCookie">;
	body: Pick<ReadableStream<Uint8Array>, "getReader" | "cancel"> | null;
};
export interface CodexToolHttpResponse {
	status: number;
	statusText: string;
	headers: Pick<Headers, "get">;
	text: string;
	/** Use only on decoded strings, not raw JSON or encoded image bytes. */
	redact(text: string): string;
}

export function isCloudflareChallenge({
	status,
	headers,
	text,
}: CodexToolHttpResponse): boolean {
	return (
		status === 403 &&
		(headers.get("cf-mitigated")?.toLowerCase() === "challenge" ||
			(headers.get("server")?.toLowerCase() === "cloudflare" &&
				text.trimStart().startsWith("<html")) ||
			/cloudflare/i.test(text))
	);
}
export function isAccessRejected({
	status,
	text,
}: CodexToolHttpResponse): boolean {
	return (
		status === 401 ||
		(status === 403 &&
			/auth|token|credential|access_enforcement|oauth/i.test(text))
	);
}

function responseSecrets(headers: Headers) {
	const token = headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
	const sensitiveCookies = new Map<string, { name: string; value: string }>();
	const rememberCookie = (pair: string) => {
		const separator = pair.indexOf("=");
		const value = pair.slice(separator + 1).trim();
		const name = pair.slice(0, separator).trim();
		if (separator > 0 && value)
			sensitiveCookies.set(`${name}=${value}`, { name, value });
	};
	const redact = (text: string) => {
		if (token) text = text.replaceAll(token, "[redacted]");
		for (const { name, value } of sensitiveCookies.values()) {
			// Short control-cookie values (e.g. "0") must not corrupt references,
			// numeric JSON fields or unrelated prose. Exact/header echoes are still private.
			text =
				text === value
					? "[redacted]"
					: text.replaceAll(`${name}=${value}`, `${name}=[redacted]`);
			if (value.length >= 8) text = text.replaceAll(value, "[redacted]");
		}
		return text;
	};
	return { rememberCookie, redact };
}

function redirectUrl(current: URL, location: string, redirects: number) {
	if (redirects >= MAX_REDIRECTS)
		throw new Error(
			"Codex tool request exceeded " + MAX_REDIRECTS + " redirects",
		);
	const next = URL.parse(location, current);
	if (!next || next.protocol !== "https:" || next.username || next.password)
		throw new Error(
			"Codex tool request refused an invalid or insecure redirect",
		);
	if (isChatGptCookieUrl(current) && !isChatGptCookieUrl(next))
		throw new Error("Codex tool request refused redirect outside ChatGPT");
	return next;
}

function redirectRequest(
	headers: Headers,
	method: string,
	body: string | undefined,
	status: number,
	crossOrigin: boolean,
) {
	if (
		(status === 303 && method !== "GET" && method !== "HEAD") ||
		((status === 301 || status === 302) && method === "POST")
	) {
		method = "GET";
		body = undefined;
		for (const name of [
			"content-encoding",
			"content-language",
			"content-location",
			"content-type",
			"content-length",
		])
			headers.delete(name);
	}
	if (crossOrigin) {
		// Never replay a prompt, image or arbitrary provider header to a new origin.
		if (body !== undefined)
			throw new Error("Codex tool request refused cross-origin body redirect");
		headers = new Headers();
	}
	return { headers, method, body };
}

export async function fetchCodexTool(
	url: string,
	options: {
		method: string;
		headers: Headers;
		body?: string;
		signal?: AbortSignal | null;
		maxResponseBytes?: number;
		cookieStore?: ChatGptCloudflareCookieStore;
		fetch?: (url: URL, init: Hop) => Promise<HttpResponse>;
	},
): Promise<CodexToolHttpResponse> {
	let current = providerUrl(url);
	let method = options.method.toUpperCase();
	let body = options.body;
	let baseHeaders = new Headers(options.headers);
	const { rememberCookie, redact } = responseSecrets(baseHeaders);
	const send = options.fetch ?? globalThis.fetch;
	for (let redirects = 0; ; redirects++) {
		const headers = new Headers(baseHeaders);
		const cookie = options.cookieStore?.requestHeader(current);
		if (cookie) headers.set("cookie", cookie);
		for (const pair of (headers.get("cookie") ?? "").split(";"))
			rememberCookie(pair);
		const response = await send(current, {
			method,
			headers,
			...(body === undefined ? {} : { body }),
			...(options.signal ? { signal: options.signal } : {}),
			redirect: "manual",
		});
		const { status, statusText } = response;
		const location = redirectLocation(status, response.headers.get("location"));
		try {
			const received = response.headers.getSetCookie();
			for (const header of received)
				rememberCookie(header.split(";", 1)[0] ?? "");
			options.cookieStore?.storeResponse(current, received);
			if (location) {
				const next = redirectUrl(current, location, redirects);
				({
					headers: baseHeaders,
					method,
					body,
				} = redirectRequest(
					baseHeaders,
					method,
					body,
					status,
					next.origin !== current.origin,
				));
				current = next;
			}
		} catch (error) {
			await response.body?.cancel();
			throw error;
		}
		if (!location)
			return {
				status,
				statusText,
				headers: response.headers,
				text: await readBoundedText(
					response,
					options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
				),
				redact,
			};
		await response.body?.cancel();
	}
}

function redirectLocation(
	status: number,
	location: string | null,
): string | undefined {
	return location && [301, 302, 303, 307, 308].includes(status)
		? location
		: undefined;
}

async function readBoundedText(
	response: HttpResponse,
	maxBytes: number,
): Promise<string> {
	const contentLength = Number(response.headers.get("content-length"));
	if (Number.isFinite(contentLength) && contentLength > maxBytes) {
		await response.body?.cancel();
		throw new Error("Codex tool response exceeded " + maxBytes + " bytes");
	}
	if (!response.body) return "";
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let total = 0;
	let text = "";
	try {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			total += chunk.value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				throw new Error("Codex tool response exceeded " + maxBytes + " bytes");
			}
			text += decoder.decode(chunk.value, { stream: true });
		}
		return text + decoder.decode();
	} finally {
		reader.releaseLock();
	}
}
