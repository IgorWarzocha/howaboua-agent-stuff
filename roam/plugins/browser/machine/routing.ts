import type { Context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MachineEnvironment } from "@earendil-works/pi-roam/v1/worker/environments";
import { BrowserMachine, permitted, type Machine } from "./machine.ts";
import { Tabs } from "../automation/tabs.ts";
import type { CdpLaunchOptions } from "./cdp-client.ts";
import { PaneTabs } from "../pane/registry.ts";
export type Config = {
	url: string;
	timeoutMs: number;
	launch: CdpLaunchOptions;
	fps: number;
};
export class Routing {
	#machines: readonly Machine[] = [];
	#entry: (machine: Machine) => MachineEnvironment | undefined = () =>
		undefined;
	#config: Config | undefined;
	#routes = new Map<MachineId, BrowserMachine>();
	#tabs = new Map<MachineId, Map<string, Tabs>>();
	#panes = new Map<MachineId, PaneTabs>();
	#order = 0;
	#context: Context | undefined;

	configure(config?: Config) {
		const current = this.#config;
		if (
			current &&
			config &&
			current.url === config.url &&
			JSON.stringify(current.launch) === JSON.stringify(config.launch)
		) {
			current.fps = config.fps;
			current.timeoutMs = config.timeoutMs;
			return;
		}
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
		const pane = this.pane(id);
		let conversations = this.#tabs.get(id);
		if (!conversations) this.#tabs.set(id, (conversations = new Map()));
		let tabs = conversations.get(conversation);
		if (!tabs) {
			tabs = new Tabs({ config, machine, pane });
			conversations.set(conversation, tabs);
		}
		return tabs;
	}

	pane(id: MachineId) {
		let pane = this.#panes.get(id);
		if (!pane) {
			pane = new PaneTabs(
				() => ++this.#order,
				(tab) => {
					for (const tabs of this.#tabs.get(id)?.values() ?? [])
						tabs.interrupt(tab);
				},
			);
			this.#panes.set(id, pane);
		}
		return pane;
	}
	#remove(id: MachineId) {
		for (const tabs of this.#tabs.get(id)?.values() ?? []) tabs.stop();
		this.#tabs.delete(id);
		this.#routes.get(id)?.close();
		this.#routes.delete(id);
		this.#panes.get(id)?.clear();
	}

	reset() {
		for (const id of this.#routes.keys()) this.#remove(id);
		this.#config = undefined;
	}
}
