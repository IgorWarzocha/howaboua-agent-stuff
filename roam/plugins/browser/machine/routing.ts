import type { Context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MachineEnvironment } from "@earendil-works/pi-roam/v1/worker/environments";
import type { Profile } from "../contract.ts";
import {
	type Browser,
	ownBrowser,
	probeOwnBrowser,
	probeUserBrowser,
	userBrowser,
	type UserBrowserConfig,
} from "./browsers.ts";
import { CdpClient } from "./cdp-client.ts";
import { DialogListeners } from "./dialogs.ts";
import { BrowserMachine, permitted, type Machine } from "./machine.ts";
import { Tabs } from "../automation/tabs.ts";
import { PaneTabs, type SavedTab } from "../pane/registry.ts";

export type Config = UserBrowserConfig & {
	/** Whether agents may use the person's own browser. */
	allowUser: boolean;
};
export type SavedTabs = Record<string, SavedTab[]>;
type Route = {
	machine: BrowserMachine;
	own: Browser;
	user: Browser;
	dialogs?: DialogListeners;
};

export class Routing {
	#machines: readonly Machine[] = [];
	#entry: (machine: Machine) => MachineEnvironment | undefined = () =>
		undefined;
	#config: Config | undefined;
	#routes = new Map<MachineId, Route>();
	#tabs = new Map<MachineId, Map<string, Tabs>>();
	#panes = new Map<MachineId, PaneTabs>();
	#order = 0;
	#context: Context | undefined;
	/** Tabs from before a restart, until their machine is there to check them. */
	#saved: SavedTabs = {};
	/** An agent waited for a tab and a person handed it back. */
	returned: (
		conversation: string,
		tab: { id: string; url: string },
		by: string,
	) => void = () => {};
	changed: (tabs: SavedTabs) => void = () => {};

	configure(config?: Config) {
		const current = this.#config;
		if (
			current &&
			config &&
			current.url === config.url &&
			current.command === config.command &&
			current.profileDirectory === config.profileDirectory
		) {
			current.allowUser = config.allowUser;
			return;
		}
		this.reset();
		this.#config = config;
		this.#restore();
	}

	machines(
		machines: readonly Machine[],
		entry: (machine: Machine) => MachineEnvironment | undefined,
		context: Context,
	) {
		this.#context = context;
		this.#machines = machines;
		this.#entry = entry;
		for (const [id, { machine }] of this.#routes) {
			const held = machines.find((m) => m.thing === id);
			if (
				!held ||
				held.ref !== machine.machine.ref ||
				!permitted(held) ||
				entry(held) !== machine.entry
			)
				this.#remove(id);
		}
		this.#restore();
	}

	list() {
		return this.#machines
			.filter((m) => permitted(m) && this.#entry(m))
			.map((m) => ({ machine: m.thing, name: m.ref.name.value }));
	}

	/** Passive non-secret readiness probe per machine; never starts Chromium. */
	async status(host?: string, signal?: AbortSignal) {
		const available = this.list();
		const selected = host
			? (() => {
					const byId = available.filter((m) => m.machine === host);
					const matches = byId.length
						? byId
						: available.filter((m) => m.name === host);
					if (matches.length !== 1)
						throw new Error(
							"Choose a permitted host by machine ID. Call browser with {} to list machines.",
						);
					return matches;
				})()
			: available;
		const config = this.#config;
		const machines = await Promise.all(
			selected.map(async ({ machine: id, name }) => {
				const openTabs = this.#panes.get(id)?.saved().length ?? 0;
				if (!config) {
					return {
						machine: id,
						name,
						enabled: false,
						allowUser: false,
						openTabs,
					};
				}
				const route = this.resolve(id);
				const [own, user] = await Promise.all([
					probeOwnBrowser(route.machine, config.command, signal),
					config.allowUser
						? probeUserBrowser(route.machine, config, signal)
						: Promise.resolve({
								allowed: false as const,
								requestHint:
									'Raise pi__things__workspace__request with kind "howaboua.browser.settings" and prefill { input: { allowUser: true } } to ask the user.',
							}),
				]);
				return {
					machine: id,
					name,
					enabled: true,
					allowUser: config.allowUser,
					openTabs,
					own,
					user,
				};
			}),
		);
		return {
			enabled: Boolean(config),
			allowUser: Boolean(config?.allowUser),
			machines,
		};
	}

	resolve(id: MachineId) {
		const held = this.#machines.find((m) => m.thing === id);
		const config = this.#config;
		if (!config || !held || !this.#context || !permitted(held))
			throw new Error(
				"Browser unavailable on this machine. Call browser with {} to list machines.",
			);
		const entry = this.#entry(held);
		if (!entry) throw new Error("Browser machine transport unavailable");
		let route = this.#routes.get(id);
		if (route && route.machine.entry !== entry) {
			this.#remove(id);
			route = undefined;
		}
		if (!route) {
			const machine = new BrowserMachine(held, entry, this.#context);
			route = {
				machine,
				own: ownBrowser(machine, config.command),
				user: userBrowser(machine, config),
			};
			this.#routes.set(id, route);
			route.dialogs = new DialogListeners(this.pane(id), (profile) =>
				this.client(id, profile, { role: "watcher" }),
			);
		}
		route.machine.check();
		return { ...route, config };
	}

	/** The browser a tab of `profile` lives in. */
	browser(id: MachineId, profile: Profile) {
		const route = this.resolve(id);
		return profile === "user" ? route.user : route.own;
	}

	client(
		id: MachineId,
		profile: Profile,
		options?: ConstructorParameters<typeof CdpClient>[1],
	) {
		return new CdpClient(this.browser(id, profile), options);
	}

	lookupTab(ref: string, host?: string, conversation?: string) {
		const machines = this.list();
		const exact = machines.find((m) => m.machine === host);
		const candidates = exact
			? [exact]
			: machines.filter((m) => !host || m.name === host);
		const [selected] = candidates;
		if (!selected || candidates.length !== 1) return undefined;
		const id = selected.machine;
		const pane = this.#panes.get(id);
		if (!pane) return undefined;
		const tabs =
			conversation === undefined
				? undefined
				: this.#tabs.get(id)?.get(conversation);
		return Tabs.lookup(ref, pane, tabs);
	}

	tabs(id: MachineId, conversation: string, name: string) {
		this.resolve(id);
		let conversations = this.#tabs.get(id);
		if (!conversations) this.#tabs.set(id, (conversations = new Map()));
		let tabs = conversations.get(conversation);
		if (!tabs) {
			tabs = new Tabs({
				check: () => this.resolve(id).machine.check(),
				client: (profile) => this.client(id, profile),
				allowUser: () => this.resolve(id).config.allowUser,
				pane: this.pane(id),
				listening: async (tab, signal) =>
					this.#routes.get(id)?.dialogs?.ready(tab, signal),
				conversation,
			});
			conversations.set(conversation, tabs);
		}
		tabs.name = name;
		return tabs;
	}

	/** An agent's run ended, so it is no longer in any browser. */
	leave(conversation: string) {
		for (const pane of this.#panes.values()) pane.leave(conversation);
	}

	pane(id: MachineId) {
		let pane = this.#panes.get(id);
		if (!pane) {
			pane = new PaneTabs(() => ++this.#order, {
				interrupt: (tab, by) => {
					for (const tabs of this.#tabs.get(id)?.values() ?? [])
						tabs.interrupt(tab, by);
				},
				returned: (conversation, page, by) =>
					this.returned(conversation, page, by),
				emptied: (context) => {
					void this.#forget(id, context);
				},
			});
			this.#panes.set(id, pane);
			pane.watch(() => this.#save());
		}
		return pane;
	}

	async #forget(id: MachineId, context: string) {
		let client: CdpClient | undefined;
		try {
			client = this.client(id, "private");
			await client.disposeContext(context);
		} catch {
			// The browser already closed, and the private space went with it.
		} finally {
			client?.disconnect();
		}
	}

	#save() {
		const tabs: SavedTabs = { ...this.#saved };
		for (const [id, pane] of this.#panes) {
			const saved = pane.saved();
			if (saved.length) tabs[id] = [...(this.#saved[id] ?? []), ...saved];
		}
		this.changed(tabs);
	}

	restore(saved: SavedTabs) {
		this.#saved = saved;
		this.#restore();
	}

	#restore() {
		if (!this.#config) return;
		for (const id of Object.keys(this.#saved) as MachineId[]) {
			if (!this.list().some(({ machine }) => machine === id)) continue;
			const tabs = this.#saved[id] ?? [];
			delete this.#saved[id];
			void this.#reopen(id, tabs);
		}
	}

	/** Brings back the tabs that are still open, in order. Never starts a browser. */
	async #reopen(id: MachineId, tabs: SavedTab[]) {
		const lists = await Promise.all(
			(["agent", "user"] as const).map(async (profile) => {
				const mine = tabs.some(
					(tab) => (tab.profile === "user") === (profile === "user"),
				);
				if (!mine) return [];
				let client: CdpClient | undefined;
				try {
					client = this.client(id, profile);
					return await client.listTargets();
				} catch {
					// The browser closed meanwhile.
					return [];
				} finally {
					client?.disconnect();
				}
			}),
		);
		const open = new Map(lists.flat().map((page) => [page.id, page]));
		for (const tab of tabs) {
			const page = open.get(tab.id);
			if (page) this.pane(id).add(page, tab);
		}
	}

	#remove(id: MachineId) {
		for (const tabs of this.#tabs.get(id)?.values() ?? []) tabs.stop();
		this.#tabs.delete(id);
		this.#routes.get(id)?.dialogs?.close();
		const route = this.#routes.get(id);
		void route?.machine.close(route.user.release?.());
		this.#routes.delete(id);
		const pane = this.#panes.get(id);
		if (!pane) return;
		// The tabs stay open. Remember them for when the machine is back.
		const saved = pane.saved();
		if (saved.length) this.#saved[id] = saved;
		pane.clear();
	}

	reset() {
		for (const id of this.#routes.keys()) this.#remove(id);
		this.#config = undefined;
	}
}
