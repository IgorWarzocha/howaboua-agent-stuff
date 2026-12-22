import type { BrowserTab, BrowserActivity } from "../contract.ts";
import type { CdpClient, CdpTarget } from "../machine/cdp-client.ts";

export const ACTIVITY_HOLD_MS = 2000;
type Page = Pick<CdpTarget, "id" | "title" | "url">;
type Tab = {
	page: Page;
	order: number;
	owner: symbol | undefined;
	request: BrowserTab["request"];
	actions: Map<CdpClient, BrowserActivity>;
	finishedAt?: number;
};

// One registry per session machine. Discovery may refresh metadata, never add a tab.
export class PaneTabs {
	readonly #tabs = new Map<string, Tab>();
	readonly #observers = new Set<() => void>();
	readonly #order: () => number;
	readonly #interrupt: (id: string) => void;
	constructor(order: () => number, interrupt: (id: string) => void) {
		this.#order = order;
		this.#interrupt = interrupt;
	}
	watch(observer: () => void) {
		this.#observers.add(observer);
		return () => {
			this.#observers.delete(observer);
		};
	}
	#notify() {
		for (const notify of this.#observers) notify();
	}
	snapshot(key: symbol): BrowserTab[] {
		return [...this.#tabs.values()].map(
			({ page: { id, title, url }, owner, order, request, actions }) => ({
				id,
				title,
				url,
				order,
				request,
				browsing: actions.size > 0,
				control: !owner ? "agent" : owner === key ? "manual" : "occupied",
			}),
		);
	}
	has(id: string) {
		return this.#tabs.has(id);
	}
	ids() {
		return this.#tabs.keys();
	}
	#require(id: string) {
		const tab = this.#tabs.get(id);
		if (!tab) throw new Error("Tab no longer available");
		return tab;
	}
	add(page: Page, owner?: symbol) {
		let tab = this.#tabs.get(page.id);
		if (!tab) {
			tab = {
				page,
				order: this.#order(),
				owner,
				request: "none",
				actions: new Map(),
			};
			this.#tabs.set(page.id, tab);
		} else tab.page = page;
		this.#notify();
		return tab;
	}
	// Only prune targets known before the discovery request started.
	async refresh(client: CdpClient, signal?: AbortSignal) {
		const known = [...this.#tabs.values()];
		const pages = new Map(
			(await client.listTargets(signal)).map((page) => [page.id, page]),
		);
		let changed = false;
		for (const tab of known) {
			const { id, title, url } = tab.page;
			if (this.#tabs.get(id) !== tab) continue;
			const page = pages.get(id);
			if (!page) this.#tabs.delete(id);
			else if (page.title !== title || page.url !== url) tab.page = page;
			else continue;
			changed = true;
		}
		if (changed) this.#notify();
		return pages;
	}
	closed(id: string) {
		if (this.#tabs.delete(id)) this.#notify();
	}
	clear() {
		this.#tabs.clear();
		this.#notify();
	}
	allowed(id: string) {
		const tab = this.#tabs.get(id);
		if (!tab?.owner) return;
		if (tab.request !== "input") {
			tab.request = "control";
			this.#notify();
		}
		throw new Error(
			"A person controls this tab. Wait for them to return control. Other tabs are available.",
		);
	}
	requestInput(id: string) {
		const tab = this.#require(id);
		tab.request = "input";
		this.#notify();
	}
	takeover(id: string, key: symbol, take: boolean) {
		const tab = this.#require(id);
		if (tab.owner && tab.owner !== key)
			throw new Error("Another person controls this tab");
		if (take) {
			if (tab.owner) return;
			tab.owner = key;
			tab.actions.clear();
			delete tab.finishedAt;
			this.#interrupt(id);
		} else {
			tab.owner = undefined;
			tab.request = "none";
		}
		this.#notify();
	}
	release(key: symbol) {
		for (const [id, tab] of this.#tabs)
			if (tab.owner === key) this.takeover(id, key, false);
	}
	activity(id: string) {
		const actions = this.#tabs.get(id)?.actions;
		return actions?.values().next().value ?? null;
	}
	recent(id: string) {
		const finished = this.#tabs.get(id)?.finishedAt;
		return (
			finished !== undefined && performance.now() - finished < ACTIVITY_HOLD_MS
		);
	}
	focus(page: Page, client: CdpClient) {
		this.allowed(page.id);
		const tab = this.add(page);
		tab.actions.set(client, { pointer: null });
		client.setHandlers({
			onPointer: (x, y) => {
				if (!tab.actions.has(client)) return;
				tab.actions.set(client, { pointer: { x, y } });
				this.#notify();
			},
		});
		this.#notify();
	}
	finished(client: CdpClient) {
		for (const tab of this.#tabs.values())
			if (tab.actions.delete(client)) {
				tab.finishedAt = performance.now();
				this.#notify();
				break;
			}
	}
}
