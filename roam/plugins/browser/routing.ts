import type { Context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MachineEnvironment } from "@earendil-works/pi-roam/v1/worker/environments";
import { BrowserMachine, permitted, type Machine } from "./machine.ts";
import { Tabs, type Endpoint } from "./tabs.ts";
import type { BrowserActivity } from "./contract.ts";
import type { CdpClient } from "./cdp-client.ts";

export type Config = Pick<Endpoint, "url" | "timeoutMs" | "launch"> & {
	fps: number;
};
type Observer = (machine: MachineId, tab: string, manual: boolean) => void;
export const ACTIVITY_HOLD_MS = 2000;

export class Routing {
	#machines: readonly Machine[] = [];
	#entry: (machine: Machine) => MachineEnvironment | undefined = () =>
		undefined;
	#config: Config | undefined;
	#routes = new Map<MachineId, BrowserMachine>();
	#tabs = new Map<MachineId, Map<string, Tabs>>();
	#focused = new Map<MachineId, string>();
	#activity = new Map<
		MachineId,
		{ client: CdpClient; value: BrowserActivity } | { finishedAt: number }
	>();
	#manual = new Map<MachineId, { key: symbol; temporary: boolean }>();
	#observers = new Set<Observer>();
	#active: MachineId | null = null;
	#context: Context | undefined;

	configure(config?: Config) {
		if (JSON.stringify(this.#config) === JSON.stringify(config)) return;
		this.reset();
		this.#config = config;
	}

	machines(
		machines: readonly Machine[],
		entry: (machine: Machine) => MachineEnvironment | undefined,
		context: Context,
	) {
		this.#context = context;
		this.#machines = machines;
		this.#entry = entry;
		for (const [id, route] of this.#routes) {
			const held = machines.find((m) => m.thing === id);
			if (
				!held ||
				held.ref !== route.machine.ref ||
				!permitted(held) ||
				entry(held) !== route.entry
			)
				this.#remove(id);
		}
	}

	list() {
		return this.#machines
			.filter((m) => permitted(m) && this.#entry(m))
			.map((m) => ({ machine: m.thing, name: m.ref.name.value }));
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
		let machine = this.#routes.get(id);
		if (machine && machine.entry !== entry) {
			this.#remove(id);
			machine = undefined;
		}
		if (!machine) {
			machine = new BrowserMachine(held, entry, this.#context);
			this.#routes.set(id, machine);
		}
		machine.check();
		return { machine, config };
	}

	tabs(id: MachineId, conversation: string) {
		const { machine, config } = this.resolve(id);
		const agentAllowed = () => {
			machine.check();
			if (this.manual(id))
				throw new Error(
					"A person has taken control of this browser. Wait until they release it.",
				);
		};
		agentAllowed();
		let conversations = this.#tabs.get(id);
		if (!conversations) this.#tabs.set(id, (conversations = new Map()));
		let tabs = conversations.get(conversation);
		if (!tabs) {
			tabs = new Tabs({
				...config,
				machine,
				agentAllowed,
				closed: (tab) => this.closed(id, tab),
				focus: (tab, client) => {
					if (this.#routes.get(id) !== machine || this.manual(id)) return;
					this.#active = id;
					this.#focused.set(id, tab);
					this.#activity.set(id, { client, value: { pointer: null } });
					client.setHandlers({
						onPointer: (x, y) => {
							const action = this.#activity.get(id);
							if (!action || !("client" in action) || action.client !== client)
								return;
							action.value = { pointer: { x, y } };
							this.#notify(id);
						},
					});
					this.#notify(id);
				},
				finished: (client) => {
					const action = this.#activity.get(id);
					if (!action || !("client" in action) || action.client !== client)
						return;
					this.#activity.set(id, { finishedAt: performance.now() });
					this.#notify(id);
				},
			});
			conversations.set(conversation, tabs);
		}
		return tabs;
	}

	get active() {
		return this.#active;
	}
	connected(id: MachineId) {
		return this.#routes.has(id);
	}
	tab(id: MachineId) {
		return this.#focused.get(id) ?? "";
	}
	pending(id: MachineId) {
		for (const tabs of this.#tabs.get(id)?.values() ?? []) {
			if (tabs.pending) return tabs.pending;
		}
		return undefined;
	}
	activity(id: MachineId) {
		const action = this.#activity.get(id);
		return action && "client" in action ? action.value : null;
	}
	// Focus can mount a new pane after the tool already finished. Never
	// replay pointer coordinates into a newly attached view.
	recent(id: MachineId) {
		const action = this.#activity.get(id);
		return (
			action &&
			"finishedAt" in action &&
			performance.now() - action.finishedAt < ACTIVITY_HOLD_MS
		);
	}
	closed(id: MachineId, tab: string) {
		if (this.tab(id) !== tab) return;
		this.#focused.delete(id);
		this.#activity.delete(id);
		if (this.#active === id) this.#active = null;
		this.#notify(id);
	}
	manual(id: MachineId) {
		return this.#manual.has(id);
	}
	reserved(id: MachineId) {
		return this.#manual.get(id)?.temporary === true;
	}
	takeover(id: MachineId, key: symbol, manual: boolean, temporary = false) {
		const owner = this.#manual.get(id);
		if (manual) {
			if (owner && owner.key !== key)
				throw new Error("Another person controls this browser");
			this.#manual.set(id, { key, temporary });
			this.#activity.delete(id);
			for (const tabs of this.#tabs.get(id)?.values() ?? []) tabs.interrupt();
		} else if (owner?.key !== key) return;
		else this.#manual.delete(id);
		this.#notify(id);
	}

	watch(observer: Observer) {
		this.#observers.add(observer);
		return () => {
			this.#observers.delete(observer);
		};
	}
	#notify(id: MachineId) {
		for (const notify of this.#observers)
			notify(id, this.tab(id), this.manual(id));
	}
	#remove(id: MachineId) {
		for (const tabs of this.#tabs.get(id)?.values() ?? []) tabs.stop();
		this.#tabs.delete(id);
		this.#routes.get(id)?.close();
		this.#routes.delete(id);
		this.#focused.delete(id);
		this.#activity.delete(id);
		this.#manual.delete(id);
		if (this.#active === id) this.#active = null;
		this.#notify(id);
	}

	reset() {
		for (const id of this.#routes.keys()) this.#remove(id);
		this.#config = undefined;
	}
}
