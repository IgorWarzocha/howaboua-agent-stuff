import { connectUserArdia } from "./ardia.js";
import { connectCdp } from "./client.js";
import type { CdpTransport } from "../shared/cdp/transport.js";
import {
	getDisplayPrefixLength,
	getWebSocketUrl,
	resolvePrefix,
} from "./discovery.js";
import { waitForTurn } from "../shared/cdp/serial.js";
import { TabBridge } from "./tab-bridge.js";
import { BrowserTabs } from "./tabs.js";
import type { PageInfo } from "../shared/cdp/types.js";

import type { ActiveTab } from "../shared/browser/execute-operation.js";

interface PendingConnection<T> {
	controller: AbortController;
	promise: Promise<T>;
	value?: T;
}

interface CachedTarget {
	targetId: string;
	displayRefId: string;
	owned: boolean;
}

interface PagesCache {
	targetIds: string[];
	byTargetId: Map<string, CachedTarget>;
	refToTargetId: Map<string, string>;
}

interface BrowserConnection {
	cdp: CdpTransport;
	/** Finishes what the connection leaves running. */
	end: (() => Promise<void>) | undefined;
	tabs: BrowserTabs;
	pagesCache: PagesCache | undefined;
	pagesGeneration: number;
}

function asEventRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

function buildPagesCache(pages: PageInfo[]): PagesCache {
	const targetIds = pages.map((page) => page.targetId);
	const prefixLength = getDisplayPrefixLength(targetIds);
	const byTargetId = new Map<string, CachedTarget>();
	const refToTargetId = new Map<string, string>();
	for (const page of pages) {
		const displayRefId = page.targetId.slice(0, prefixLength);
		byTargetId.set(page.targetId, {
			targetId: page.targetId,
			displayRefId,
			owned: page.owned === true,
		});
		refToTargetId.set(displayRefId.toUpperCase(), page.targetId);
		refToTargetId.set(page.targetId.toUpperCase(), page.targetId);
	}
	return { targetIds, byTargetId, refToTargetId };
}

function resolveCachedTarget(
	cache: PagesCache,
	refId: string,
	missingHint: string,
): CachedTarget {
	const key = refId.toUpperCase();
	const directId = cache.refToTargetId.get(key);
	if (directId !== undefined) {
		const target = cache.byTargetId.get(directId);
		if (target) return target;
	}
	const targetId = resolvePrefix(refId, cache.targetIds, "target", missingHint);
	cache.refToTargetId.set(key, targetId);
	const target = cache.byTargetId.get(targetId);
	if (!target) throw new Error("Tab disappeared; run tabs again");
	return target;
}

function tryResolveCachedTarget(
	cache: PagesCache,
	refId: string,
	missingHint: string,
): CachedTarget | undefined {
	try {
		return resolveCachedTarget(cache, refId, missingHint);
	} catch {
		return undefined;
	}
}

export class BrowserCdpSession {
	private closing: Promise<void> | undefined;
	private root: BrowserConnection | undefined;
	private rootPending: PendingConnection<BrowserConnection> | undefined;
	private readonly ownerId: string;
	private readonly ownershipDirectory: string;
	private readonly tabs = new Map<string, TabBridge>();
	private readonly tabPromises = new Map<
		string,
		PendingConnection<TabBridge>
	>();

	constructor(ownerId: string, ownershipDirectory: string) {
		this.ownerId = ownerId;
		this.ownershipDirectory = ownershipDirectory;
	}

	async pages(signal?: AbortSignal): Promise<PageInfo[]> {
		const root = await this.rootConnection(signal);
		return this.refreshPages(root, signal);
	}

	async open(
		url: string,
		signal?: AbortSignal,
	): Promise<{
		refId: string;
	}> {
		const root = await this.rootConnection(signal);
		this.invalidatePagesCache(root);
		try {
			return await root.tabs.open(url, signal);
		} finally {
			this.invalidatePagesCache(root);
		}
	}

	async show(refId: string, signal?: AbortSignal): Promise<string> {
		const root = await this.rootConnection(signal);
		const target = await this.resolveTarget(root, refId, signal, "Run tabs.");
		try {
			await root.cdp.send(
				"Target.activateTarget",
				{ targetId: target.targetId },
				undefined,
				signal,
			);
		} catch (error) {
			this.invalidatePagesCache(root);
			throw error;
		}
		return target.displayRefId;
	}

	async closeTab(refId: string, signal?: AbortSignal): Promise<string> {
		const root = await this.rootConnection(signal);
		this.invalidatePagesCache(root);
		const resolved = await root.tabs.resolve(refId, signal);
		const targetId = resolved.page.targetId;
		this.stopPendingTab(targetId, "Tab is closing");
		const bridge = this.tabs.get(targetId);
		const close = () => root.tabs.closeTarget(targetId, resolved.refId, signal);
		try {
			const closed = bridge
				? await bridge.run(resolved.refId, signal, close)
				: await close();
			bridge?.close(false);
			return closed.refId;
		} finally {
			this.invalidatePagesCache(root);
		}
	}

	async withTab<T>(
		refId: string,
		signal: AbortSignal | undefined,
		action: (tab: ActiveTab) => Promise<T>,
		rendering: "background" | "foreground" = "background",
	): Promise<T> {
		const root = await this.rootConnection(signal);
		const target = await this.resolveTarget(root, refId, signal, "Run tabs.");
		const targetId = target.targetId;
		let bridge = this.tabs.get(targetId);
		if (!bridge) {
			let pending = this.tabPromises.get(targetId);
			if (!pending) {
				const controller = new AbortController();
				const promise = this.connectTab(root, targetId, controller.signal);
				pending = { controller, promise };
				this.tabPromises.set(targetId, pending);
				void promise.then(
					(value) => {
						pending!.value = value;
					},
					() => {
						if (this.tabPromises.get(targetId) === pending) {
							this.tabPromises.delete(targetId);
						}
					},
				);
			}
			const connected = await waitForTurn(pending.promise, signal);
			bridge = this.tabs.get(targetId);
			if (!bridge) {
				if (this.tabPromises.get(targetId) !== pending) {
					connected.close();
					throw new Error("Tab bridge was stopped while connecting");
				}
				this.tabPromises.delete(targetId);
				this.tabs.set(targetId, connected);
				bridge = connected;
			} else if (bridge !== connected) {
				connected.close();
			}
		}
		const current = bridge;
		return current.run(target.displayRefId, signal, async (tab) => {
			// Surface screenshots need a visible tab with real focus. Focus
			// emulation alone can leave capture waiting indefinitely on Chrome.
			await current.setBackgroundRendering(
				target.owned && rendering === "background",
				signal,
			);
			if (rendering === "foreground") {
				await tab.cdp.send(
					"Target.activateTarget",
					{ targetId },
					undefined,
					signal,
				);
			}
			return action(tab);
		});
	}

	async stop(refId?: string): Promise<void> {
		if (!refId) {
			for (const targetId of this.tabPromises.keys()) {
				this.stopPendingTab(targetId, "All tab bridges were stopped");
			}
			for (const bridge of this.tabs.values()) bridge.close();
			this.tabs.clear();
			return;
		}
		const root = await this.rootConnection();
		const target = await this.resolveTarget(root, refId, undefined, "");
		const targetId = target.targetId;
		this.stopPendingTab(targetId, "Tab bridge " + refId + " was stopped");
		this.tabs.get(targetId)?.close();
		this.tabs.delete(targetId);
	}

	close(): Promise<void> {
		if (this.closing) return this.closing;
		for (const targetId of this.tabPromises.keys()) {
			this.stopPendingTab(targetId, "Browser session closed", false);
		}
		for (const bridge of this.tabs.values()) bridge.close(false);
		this.tabs.clear();
		const rootPending = this.rootPending;
		this.rootPending = undefined;
		rootPending?.controller.abort(new Error("Browser session closed"));
		const root = this.root;
		this.root = undefined;
		this.closing = (async () => {
			const connected = await rootPending?.promise.catch(() => undefined);
			for (const connection of new Set([root, connected])) {
				if (!connection) continue;
				try {
					await connection.tabs.shutdown();
				} finally {
					connection.cdp.close();
					await connection.end?.();
				}
			}
		})();
		return this.closing;
	}

	private invalidatePagesCache(connection: BrowserConnection): void {
		connection.pagesGeneration++;
		connection.pagesCache = undefined;
	}

	private async refreshPages(
		root: BrowserConnection,
		signal?: AbortSignal,
	): Promise<PageInfo[]> {
		const generation = root.pagesGeneration;
		const pages = await root.tabs.list(signal);
		if (this.root === root && root.pagesGeneration === generation) {
			root.pagesCache = buildPagesCache(pages);
		}
		return pages;
	}

	private async resolveTarget(
		root: BrowserConnection,
		refId: string,
		signal: AbortSignal | undefined,
		missingHint: string,
	): Promise<CachedTarget> {
		const cached = root.pagesCache;
		if (cached) {
			const match = tryResolveCachedTarget(cached, refId, missingHint);
			if (match) return match;
		}
		const pages = await this.refreshPages(root, signal);
		const fresh = buildPagesCache(pages);
		return resolveCachedTarget(fresh, refId, missingHint);
	}

	private async rootConnection(
		signal?: AbortSignal,
	): Promise<BrowserConnection> {
		if (this.closing) throw new Error("Browser session closed");
		if (this.root) return this.root;
		let pending = this.rootPending;
		if (!pending) {
			const controller = new AbortController();
			const promise = this.connectRoot(controller.signal);
			pending = { controller, promise };
			this.rootPending = pending;
			void promise.then(
				(value) => {
					pending!.value = value;
					if (this.rootPending === pending) this.rootPending = undefined;
				},
				() => {
					if (this.rootPending === pending) this.rootPending = undefined;
				},
			);
		}
		return waitForTurn(pending.promise, signal);
	}

	private async connectTab(
		root: BrowserConnection,
		targetId: string,
		signal?: AbortSignal,
	): Promise<TabBridge> {
		let bridge: TabBridge | undefined;
		try {
			bridge = await TabBridge.attach(
				root.cdp,
				targetId,
				() => {
					if (bridge && this.tabs.get(targetId) === bridge) {
						this.tabs.delete(targetId);
					}
					const pending = this.tabPromises.get(targetId);
					if (bridge && pending?.value === bridge) {
						this.tabPromises.delete(targetId);
					}
				},
				signal,
			);
			return bridge;
		} catch (error) {
			this.invalidatePagesCache(root);
			throw error;
		}
	}

	private stopPendingTab(
		targetId: string,
		message: string,
		detach = true,
	): void {
		const pending = this.tabPromises.get(targetId);
		if (!pending) return;
		this.tabPromises.delete(targetId);
		pending.controller.abort(new Error(message));
		void pending.promise.then(
			(bridge) => bridge.close(detach),
			() => undefined,
		);
	}

	private async connectRoot(signal: AbortSignal): Promise<BrowserConnection> {
		const ardia = await connectUserArdia(signal);
		const url = ardia ? "ardia" : await getWebSocketUrl();
		const client = ardia?.cdp ?? (await connectCdp(url, signal));
		try {
			await client.send(
				"Target.setDiscoverTargets",
				{ discover: true },
				undefined,
				signal,
			);
			signal.throwIfAborted();
			if (this.closing) throw new Error("Browser session closed");
		} catch (error) {
			client.close();
			await ardia?.end();
			throw error;
		}
		const connection: BrowserConnection = {
			cdp: client,
			end: ardia?.end,
			tabs: new BrowserTabs(client, this.ownerId, this.ownershipDirectory, url),
			pagesCache: undefined,
			pagesGeneration: 0,
		};
		client.onEvent("Target.targetCreated", (value) => {
			const targetInfo = asEventRecord(asEventRecord(value)?.["targetInfo"]);
			const type = targetInfo?.["type"];
			if (type === undefined || type === "page") {
				this.invalidatePagesCache(connection);
			}
		});
		client.onEvent("Target.targetDestroyed", (value) => {
			const targetId = asEventRecord(value)?.["targetId"];
			if (
				!connection.pagesCache ||
				typeof targetId !== "string" ||
				connection.pagesCache.byTargetId.has(targetId)
			) {
				this.invalidatePagesCache(connection);
			}
		});
		client.onEvent("Target.targetInfoChanged", (value) => {
			const targetInfo = asEventRecord(asEventRecord(value)?.["targetInfo"]);
			if (!targetInfo) return;
			const type = targetInfo["type"];
			if (type !== undefined && type !== "page") return;
			const cache = connection.pagesCache;
			if (!cache) return;
			const targetId = targetInfo["targetId"];
			const targetUrl = targetInfo["url"];
			if (typeof targetId !== "string" || typeof targetUrl !== "string") {
				this.invalidatePagesCache(connection);
				return;
			}
			const wasDisplayed = cache.byTargetId.has(targetId);
			const isDisplayed = !targetUrl.startsWith("chrome://");
			if (wasDisplayed !== isDisplayed) {
				this.invalidatePagesCache(connection);
			}
		});
		this.root = connection;
		client.onClose(() => {
			if (this.root !== connection) return;
			this.root = undefined;
			void connection.end?.();
		});
		return connection;
	}
}
