import { createHash } from "node:crypto";
type DiscoveryOptions = {
	fetch?: typeof fetch | undefined;
	signal?: AbortSignal | undefined;
};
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
/** Codex leaves models newer than this version out of the catalog. Raise it with each new model. */
export const CODEX_CATALOG_VERSION = "0.177.1";
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

async function discover(
	url: string,
	headers: Headers,
	fetchFn: typeof fetch,
	signal: AbortSignal,
): Promise<Catalog> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 5000);

	try {
		const response = await fetchFn(url, {
			headers,
			redirect: "error",
			signal: AbortSignal.any([signal, controller.signal]),
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			throw new Error("Catalog unavailable");
		}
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
	options: DiscoveryOptions,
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

export async function daybreakProgram(
	url: string,
	headers: Headers,
	options: DiscoveryOptions,
	modelId: string,
	enabled: boolean,
) {
	const key = createHash("sha256")
		.update(url)
		.update(JSON.stringify([...headers].sort()))
		.digest("hex");
	let cached = catalogs.get(key);
	if (!cached || cached.expires <= Date.now()) {
		cached = await loadCatalog(key, url, headers, options);
	}
	if (options.signal?.aborted) throw new Error("Request was aborted");
	const programs = cached.catalog?.get(modelId);
	return enabled
		? programs?.includes("daybreak_blue")
			? "daybreak_blue"
			: programs?.includes("daybreak_red")
				? "daybreak_red"
				: undefined
		: programs?.includes("standard")
			? "standard"
			: undefined;
}
