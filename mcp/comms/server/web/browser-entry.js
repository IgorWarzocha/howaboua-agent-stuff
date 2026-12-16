import { startCommsApp } from "./app.js";
import { configureRuntime } from "./session.js";

const initialFragment = new URLSearchParams(location.hash.slice(1));
const token = initialFragment.get("view") ?? "";
const etagCache = new Map();
const MAX_ETAG_ENTRIES = 64;

function rememberEtag(key, etag, data) {
	if (etagCache.has(key)) etagCache.delete(key);
	else if (etagCache.size >= MAX_ETAG_ENTRIES) {
		const oldest = etagCache.keys().next().value;
		if (oldest !== undefined) etagCache.delete(oldest);
	}
	etagCache.set(key, { etag, data });
}

configureRuntime({
	initialFragment,
	syncHash: true,
	host: null,
	request: async (method, path, options = {}) => {
		const url = new URL(path, location.origin);
		if (options.params) {
			for (const [key, value] of Object.entries(options.params)) {
				if (value) url.searchParams.set(key, value);
			}
		}
		const headers = {};
		if (token) headers["Authorization"] = `Bearer ${token}`;
		if (options.body !== undefined)
			headers["Content-Type"] = "application/json";
		const cacheKey = url.href;
		const cached = method === "GET" ? etagCache.get(cacheKey) : undefined;
		if (cached) headers["If-None-Match"] = cached.etag;
		else if (method !== "GET") etagCache.clear();
		const response = await fetch(url, {
			method,
			headers,
			...(options.body !== undefined
				? { body: JSON.stringify(options.body) }
				: {}),
			cache: "no-store",
			signal: AbortSignal.timeout(30_000),
		});
		if (response.status === 304 && cached) return cached.data;
		const data = await response.json();
		if (!response.ok) {
			if (response.status === 401) {
				const live = document.getElementById("live");
				if (live) live.checked = false;
			}
			throw new Error(
				typeof data.error === "string"
					? data.error
					: `Request failed (${response.status}).`,
			);
		}
		if (method === "GET") {
			const etag = response.headers.get("etag");
			if (etag) rememberEtag(cacheKey, etag, data);
		}
		return data;
	},
});

startCommsApp();
