import type {
	AgentPresence,
	BrowserTab,
	PageDialog,
	Profile,
} from "../contract.ts";
import type { CdpClient } from "../machine/cdp-client.ts";
import type { CdpTarget } from "../machine/control.ts";
import { describeDialog } from "../shared/cdp/effects.ts";

/** An agent doing other work for this long has left the browser. */
const AWAY_MS = 90_000;
/** Long enough to read what it just did. */
const LINGER_MS = 900;
type Page = Pick<CdpTarget, "id" | "title" | "url">;
/** A dialog a page is showing, and how to answer it. */
export type OpenDialog = PageDialog & {
	answer: (accept: boolean, text?: string) => Promise<unknown>;
};
type Tab = {
	page: Page;
	dialog: OpenDialog | undefined;
	order: number;
	profile: Profile;
	/** The private space it lives in, which goes with its last tab. */
	context: string | undefined;
	/** The conversation that opened it. */
	by: string | undefined;
	owner: Viewer | undefined;
	request: BrowserTab["request"];
	requestedBy: string | undefined;
	visited: number;
};
type Presence = AgentPresence & {
	tab: string;
	running: number;
	away: ReturnType<typeof setTimeout> | undefined;
	linger: ReturnType<typeof setTimeout> | undefined;
};
export type SavedTab = {
	id: string;
	url: string;
	title: string;
	profile: Profile;
	context?: string;
	by?: string;
};
type Origin = {
	profile: Profile;
	context?: string | undefined;
	by?: string | undefined;
};

/** One open pane. Several people, or one person’s windows, can each have theirs. */
export type Viewer = { readonly name: string };
type Events = {
	interrupt: (tab: string, by: string) => void;
	/** A person finished in a tab an agent was waiting for. */
	returned: (conversation: string, page: Page, by: string) => void;
	/** A private space lost its last tab. */
	emptied: (context: string) => void;
};

// One registry per session machine. Discovery may refresh metadata, never add a tab.
export class PaneTabs {
	readonly #tabs = new Map<string, Tab>();
	/** Agents in the browser, by conversation. Each is in one tab. */
	readonly #agents = new Map<string, Presence>();
	/** When each agent came to the browser in its current run. */
	readonly #arrivals = new Map<string, number>();
	readonly #viewers = new Map<string, number>();
	readonly #observers = new Set<() => void>();
	readonly #order: () => number;
	readonly #events: Events;
	constructor(order: () => number, events: Events) {
		this.#order = order;
		this.#events = events;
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
	snapshot(key: Viewer): BrowserTab[] {
		return [...this.#tabs.values()].map(
			({
				page: { id, title, url },
				owner,
				order,
				request,
				profile,
				visited,
				dialog,
			}) => {
				const agents = this.#in(id);
				return {
					id,
					title,
					url,
					order,
					request,
					profile,
					visited,
					// An agent at work answers its own.
					dialog:
						dialog && !this.acting(id)
							? {
									type: dialog.type,
									message: dialog.message,
									value: dialog.value,
								}
							: null,
					agents: agents.map(([, { name }]) => name),
					arrived: Math.max(
						0,
						...agents.map(([who]) => this.#arrivals.get(who) ?? 0),
					),
					control: !owner ? "agent" : owner === key ? "manual" : "occupied",
					controller: owner?.name ?? "",
				};
			},
		);
	}
	saved(): SavedTab[] {
		return [...this.#tabs.values()].map(
			({ page: { id, url, title }, profile, context, by }) => ({
				id,
				url,
				title,
				profile,
				...(context && { context }),
				...(by && { by }),
			}),
		);
	}
	has(id: string) {
		return this.#tabs.has(id);
	}
	ids() {
		return this.#tabs.keys();
	}
	profile(id: string) {
		return this.#tabs.get(id)?.profile;
	}
	info(id: string) {
		const tab = this.#tabs.get(id);
		return tab
			? { title: tab.page.title, url: tab.page.url, profile: tab.profile }
			: undefined;
	}
	/** Tabs a conversation opened, including before a restart. */
	openedBy(conversation: string) {
		return [...this.#tabs.values()]
			.filter(({ by }) => by === conversation)
			.map(({ page }) => page.id);
	}
	/** The session's private space, while it has a tab. */
	context() {
		for (const { context } of this.#tabs.values()) if (context) return context;
		return undefined;
	}
	#require(id: string) {
		const tab = this.#tabs.get(id);
		if (!tab) throw new Error("Tab no longer available");
		return tab;
	}
	add(page: Page, { profile, context, by }: Origin, owner?: Viewer) {
		let tab = this.#tabs.get(page.id);
		if (!tab) {
			tab = {
				page,
				dialog: undefined,
				order: this.#order(),
				profile,
				context,
				by,
				owner,
				request: "none",
				requestedBy: undefined,
				visited: 0,
			};
			this.#tabs.set(page.id, tab);
		} else tab.page = page;
		this.#notify();
		return tab;
	}
	#delete(id: string) {
		const tab = this.#tabs.get(id);
		if (!tab) return false;
		this.#tabs.delete(id);
		for (const [who] of this.#in(id)) this.#remove(who);
		const { context } = tab;
		if (context && ![...this.#tabs.values()].some((t) => t.context === context))
			this.#events.emptied(context);
		return true;
	}
	// Only prune targets known before the discovery request started.
	async refresh(client: CdpClient, signal?: AbortSignal) {
		const known = [...this.#tabs.values()].filter(
			({ profile }) => (profile !== "user") === client.browser.own,
		);
		const pages = new Map(
			(await client.listTargets(signal)).map((page) => [page.id, page]),
		);
		let changed = false;
		for (const tab of known) {
			const { id, title, url } = tab.page;
			if (this.#tabs.get(id) !== tab) continue;
			const page = pages.get(id);
			if (!page) this.#delete(id);
			else if (page.title !== title || page.url !== url) tab.page = page;
			else continue;
			changed = true;
		}
		if (changed) this.#notify();
		return pages;
	}
	closed(id: string) {
		if (this.#delete(id)) this.#notify();
	}
	clear() {
		for (const who of this.#agents.keys()) this.#remove(who);
		this.#tabs.clear();
		this.#notify();
	}

	allowed(id: string, conversation: string) {
		const tab = this.#tabs.get(id);
		if (!tab?.owner) return;
		if (tab.request !== "input") tab.request = "control";
		tab.requestedBy = conversation;
		this.#notify();
		throw new Error(
			tab.owner.name +
				" is using this tab. You’ll get a message when they hand it back, so don’t poll. Your other tabs are available.",
		);
	}
	requestInput(id: string, conversation: string) {
		const tab = this.#require(id);
		tab.request = "input";
		tab.requestedBy = conversation;
		tab.visited = this.#order();
		this.#notify();
	}
	clearInputRequest(id: string, key: Viewer) {
		const tab = this.#tabs.get(id);
		if (!tab) return;
		if (tab.owner?.name === key.name) tab.owner = undefined;
		if (tab.request === "input") {
			tab.request = "none";
			tab.requestedBy = undefined;
		}
		this.#notify();
	}
	takeover(id: string, key: Viewer, take: boolean) {
		const tab = this.#require(id);
		if (tab.owner && tab.owner !== key)
			throw new Error(tab.owner.name + " controls this tab");
		if (take) {
			if (tab.owner) return;
			tab.owner = key;
			for (const [who] of this.#in(id)) this.#remove(who);
			this.#events.interrupt(id, key.name);
		} else {
			const { requestedBy } = tab;
			tab.owner = undefined;
			tab.request = "none";
			tab.requestedBy = undefined;
			if (requestedBy) this.#events.returned(requestedBy, tab.page, key.name);
		}
		this.#notify();
	}
	release(key: Viewer) {
		for (const [id, tab] of this.#tabs)
			if (tab.owner === key) this.takeover(id, key, false);
	}

	dialog(id: string, dialog: OpenDialog | undefined) {
		const tab = this.#tabs.get(id);
		if (!tab || tab.dialog === dialog) return;
		tab.dialog = dialog;
		this.#notify();
	}
	/** Runs until `action` ends or the page asks something, which holds the action up. */
	async untilDialog(id: string, action: () => Promise<unknown>) {
		const asks = () => !!this.#tabs.get(id)?.dialog;
		if (asks()) return;
		const opened = Promise.withResolvers<void>();
		const stop = this.watch(() => {
			if (asks()) opened.resolve();
		});
		try {
			await Promise.race([action(), opened.promise]);
		} finally {
			stop();
		}
	}
	async answer(id: string, key: Viewer, accept: boolean, text?: string) {
		const { owner, dialog } = this.#require(id);
		if (owner && owner !== key)
			throw new Error(owner.name + " controls this tab");
		await dialog?.answer(accept, text);
	}
	/** Clears a dialog an agent finds in its way, and says what it was. */
	async dismiss(id: string) {
		const dialog = this.#tabs.get(id)?.dialog;
		if (!dialog) return undefined;
		await dialog.answer(dialog.type === "alert");
		return describeDialog(dialog, false);
	}

	/** Someone is looking at the tab, so an agent should move at a pace they can follow. */
	viewed(id: string) {
		return (this.#viewers.get(id) ?? 0) > 0;
	}
	view(id: string) {
		this.#viewers.set(id, (this.#viewers.get(id) ?? 0) + 1);
		return () => {
			const left = (this.#viewers.get(id) ?? 1) - 1;
			if (left) this.#viewers.set(id, left);
			else this.#viewers.delete(id);
		};
	}

	#in(tab: string) {
		return [...this.#agents].filter(([, presence]) => presence.tab === tab);
	}
	agents(tab: string): AgentPresence[] {
		return this.#in(tab).map(([, { id, name, action, pointer, clicks }]) => ({
			id,
			name,
			action,
			pointer,
			clicks,
		}));
	}
	acting(tab: string) {
		return this.#in(tab).some(([, { running }]) => running > 0);
	}
	#remove(conversation: string) {
		const agent = this.#agents.get(conversation);
		clearTimeout(agent?.away);
		clearTimeout(agent?.linger);
		return this.#agents.delete(conversation);
	}
	/** An agent starts an action in a tab. Its cursor stays where it was. */
	enter(
		conversation: string,
		name: string,
		page: Page,
		origin: Origin,
		action: AgentPresence["action"],
	) {
		this.allowed(page.id, conversation);
		const tab = this.add(page, origin);
		let agent = this.#agents.get(conversation);
		if (!this.#arrivals.has(conversation))
			this.#arrivals.set(conversation, this.#order());
		if (agent?.tab !== page.id) {
			const running = agent?.running ?? 0;
			this.#remove(conversation);
			agent = {
				id: conversation,
				name,
				tab: page.id,
				action,
				pointer: null,
				clicks: 0,
				running,
				away: undefined,
				linger: undefined,
			};
			this.#agents.set(conversation, agent);
			tab.visited = this.#order();
		}
		clearTimeout(agent.away);
		clearTimeout(agent.linger);
		agent.action = action;
		agent.running++;
		this.#notify();
	}
	point(conversation: string, x: number, y: number, pressed = false) {
		const agent = this.#agents.get(conversation);
		if (!agent) return;
		agent.pointer = { x, y };
		if (pressed) agent.clicks++;
		this.#notify();
	}
	/** The action ended. The agent is still there, thinking. */
	paused(conversation: string) {
		const agent = this.#agents.get(conversation);
		if (!agent) return;
		agent.running = Math.max(0, agent.running - 1);
		if (agent.running) return;
		agent.linger = setTimeout(() => {
			agent.action = "thinking";
			this.#notify();
		}, LINGER_MS);
		agent.away = setTimeout(() => {
			if (this.#remove(conversation)) this.#notify();
		}, AWAY_MS);
		agent.away.unref();
		this.#notify();
	}
	/** The agent's run ended. */
	leave(conversation: string) {
		this.#arrivals.delete(conversation);
		if (this.#remove(conversation)) this.#notify();
	}
}
