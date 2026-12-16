import { createHash } from "node:crypto";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	buildCodexModelDiscoveryHeaders,
	extractAccountId,
	osInfoReady,
	resolveCodexUrl,
} from "./headers.ts";
import { resolveCodexUserAgent } from "./user-agent.ts";
import { combineAbortSignals } from "./sse.ts";
import type { AccessPrograms, OpenAICodexStreamOptions } from "./types.ts";

type Catalog = Map<string, string[]>;
type CachedCatalog = { expires: number; catalog: Catalog | undefined };
type InFlightCatalog = {
	fetchFn: typeof fetch;
	controller: AbortController;
	waiters: number;
	promise: Promise<CachedCatalog>;
};
const catalogs = new Map<string, CachedCatalog>();
const inFlightCatalogs = new Map<string, InFlightCatalog>();
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

async function discover(
	url: string,
	headers: Headers,
	fetchFn: typeof fetch,
	signal: AbortSignal,
): Promise<Catalog> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 5000);
	const combined = combineAbortSignals([signal, controller.signal]);
	try {
		const response = await fetchFn(url, {
			headers,
			signal: combined.signal,
		});
		if (!response.ok || !response.body) throw new Error("Catalog unavailable");
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let size = 0;
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > MAX_CATALOG_BYTES) throw new Error("Catalog too large");
				chunks.push(value);
			}
		} finally {
			await reader.cancel().catch(() => undefined);
			reader.releaseLock();
		}
		const bytes = new Uint8Array(size);
		let offset = 0;
		for (const chunk of chunks) {
			bytes.set(chunk, offset);
			offset += chunk.byteLength;
		}
		const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
		if (
			!data ||
			typeof data !== "object" ||
			!("models" in data) ||
			!Array.isArray(data.models)
		)
			throw new Error("Invalid catalog");
		const catalog: Catalog = new Map();
		for (const entry of data.models) {
			if (!entry || typeof entry !== "object" || typeof entry.slug !== "string")
				continue;
			const programs: unknown = entry.available_access_programs?.cyber;
			if (
				Array.isArray(programs) &&
				programs.every((program) => typeof program === "string")
			)
				catalog.set(entry.slug, programs);
		}
		return catalog;
	} finally {
		clearTimeout(timeout);
		combined.cleanup();
	}
}

function awaitWithAbort<T>(
	promise: Promise<T>,
	signal: AbortSignal | undefined,
	onAbort: () => void,
): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		onAbort();
		return Promise.reject(new Error("Request was aborted"));
	}
	return new Promise<T>((resolve, reject) => {
		const handleAbort = () => {
			onAbort();
			reject(new Error("Request was aborted"));
		};
		signal.addEventListener("abort", handleAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", handleAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", handleAbort);
				reject(error);
			},
		);
	});
}

function loadCatalog(
	key: string,
	url: string,
	headers: Headers,
	options: OpenAICodexStreamOptions,
): Promise<CachedCatalog> {
	const fetchFn = options.fetch ?? fetch;
	const existing = inFlightCatalogs.get(key);
	let entry: InFlightCatalog;
	if (existing && existing.fetchFn === fetchFn) {
		entry = existing;
	} else {
		const controller = new AbortController();
		const created: InFlightCatalog = {
			fetchFn,
			controller,
			waiters: 0,
			promise: (async () => {
				let catalog: Catalog | undefined;
				try {
					catalog = await discover(url, headers, fetchFn, controller.signal);
				} catch {
					if (controller.signal.aborted) throw new Error("Request was aborted");
				}
				const result: CachedCatalog = {
					catalog,
					expires: Date.now() + (catalog ? 300_000 : 30_000),
				};
				catalogs.delete(key);
				if (catalogs.size >= 8) catalogs.delete(catalogs.keys().next().value!);
				catalogs.set(key, result);
				return result;
			})().finally(() => {
				if (inFlightCatalogs.get(key) === created) inFlightCatalogs.delete(key);
			}),
		};
		// Suppress unhandled rejection if all waiters abort before settlement.
		void created.promise.catch(() => undefined);
		inFlightCatalogs.set(key, created);
		entry = created;
	}
	entry.waiters++;
	let released = false;
	const releaseWaiter = (aborted: boolean) => {
		if (released) return;
		released = true;
		entry.waiters--;
		if (aborted && entry.waiters === 0) {
			if (inFlightCatalogs.get(key) === entry) inFlightCatalogs.delete(key);
			entry.controller.abort();
		}
	};
	return awaitWithAbort(entry.promise, options.signal, () =>
		releaseWaiter(true),
	).finally(() => releaseWaiter(false));
}

// Discovery uses the same resolved route, credentials and headers as the turn.
// Neither aliases nor model names establish caller eligibility.
export async function resolveDaybreakAccess(
	model: Model<Api>,
	options: OpenAICodexStreamOptions,
	enabled: boolean,
	modelId = model.id,
): Promise<AccessPrograms | undefined> {
	if (options.signal?.aborted) throw new Error("Request was aborted");
	const token = options.apiKey;
	if (!token) throw new Error("No Codex credentials available");
	await osInfoReady;
	const headers = buildCodexModelDiscoveryHeaders(
		model.headers,
		options.headers,
		extractAccountId(token),
		token,
		resolveCodexUserAgent(options.identity),
	);
	const url = new URL(resolveCodexUrl(model.baseUrl));
	url.pathname = url.pathname.replace(/\/responses$/, "/models");
	url.searchParams.set("client_version", "0.162.0");
	const key = createHash("sha256")
		.update(url.toString())
		.update(JSON.stringify([...headers].sort()))
		.digest("hex");
	let cached = catalogs.get(key);
	if (!cached || cached.expires <= Date.now()) {
		cached = await loadCatalog(key, url.toString(), headers, options);
	}
	if (options.signal?.aborted) throw new Error("Request was aborted");
	const programs = cached.catalog?.get(modelId);
	if (enabled) {
		const cyber = programs?.includes("daybreak_blue")
			? "daybreak_blue"
			: programs?.includes("daybreak_red")
				? "daybreak_red"
				: undefined;
		if (!cyber)
			throw new Error(
				`Daybreak support for model ${modelId} could not be confirmed by the connected server. Turn Daybreak off in /codex-provider OpenAI settings, or choose a compatible model and server.`,
			);
		return { cyber };
	}
	return programs?.includes("standard") ? { cyber: "standard" } : undefined;
}
