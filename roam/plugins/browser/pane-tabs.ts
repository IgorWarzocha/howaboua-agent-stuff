import {
	method,
	nul,
	obj,
	str,
	type PersonId,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { browserPlugin } from "./plugin.ts";
import { CdpClient, type CdpTarget } from "./cdp-client.ts";
import type { BrowserMachine } from "./machine.ts";
import type { Config } from "./routing.ts";

// A document navigation can restart the session worker while Chromium
// survives. Only reclaim an exact target we opened that is still blank.
const BlankTab = browserPlugin.document("blank-tab", {
	schema: obj({ id: str() }),
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ id: "" }),
	checkpointWhen: () => true,
});

export const BlankTabs = browserPlugin.local("blank-tabs", {
	version: 1,
	params: {},
	members: {
		previous: method(obj({ key: str() }), str()),
		remember: method(obj({ key: str(), id: str() }), nul()),
	},
});

export function serveBlankTabs(host: FacetHost<PiRoamPrincipal>) {
	host.serve(BlankTabs, (_, self) => {
		const tabs = self.document(BlankTab);
		return {
			previous: async ({ key }, ctx) => (await tabs.get(key, ctx))?.id ?? "",
			remember: async ({ key, id }, ctx) => {
				await tabs.change(
					key,
					(draft) => {
						draft.id = id;
					},
					ctx,
				);
				return null;
			},
		};
	});
}

// Keep other pane tabs in memory, never across people or machine routes.
const panes = new WeakMap<BrowserMachine, Map<PersonId, PaneTabs>>();

export function paneTabs(machine: BrowserMachine, person: PersonId) {
	let people = panes.get(machine);
	if (!people) panes.set(machine, (people = new Map()));
	let tabs = people.get(person);
	if (!tabs) people.set(person, (tabs = new PaneTabs()));
	return tabs;
}

class PaneTabs {
	readonly ids = new Set<string>();
	#opening: Promise<CdpTarget> | undefined;

	prune(list: CdpTarget[]) {
		const live = new Set(list.map((tab) => tab.id));
		for (const id of this.ids) if (!live.has(id)) this.ids.delete(id);
	}

	async blank(
		machine: BrowserMachine,
		config: Config,
		list: CdpTarget[],
		previous: string,
	) {
		if (this.#opening) return this.#opening;
		const reusable = list.find(
			(t) =>
				(this.ids.has(t.id) || t.id === previous) && t.url === "about:blank",
		);
		if (reusable) {
			this.ids.add(reusable.id);
			return reusable;
		}

		// Once dispatched, finish recording the new target even if its initiating
		// view unmounts. A replacement view joins this request.
		const creator = new CdpClient(config.url, machine);
		creator.setTimeoutMs(config.timeoutMs);
		this.#opening = this.#create(creator);
		try {
			return await this.#opening;
		} finally {
			this.#opening = undefined;
			creator.disconnect();
		}
	}

	async #create(creator: CdpClient) {
		const id = await creator.createBackgroundTab("about:blank");
		this.ids.add(id);
		const target = (await creator.listTargets()).find((t) => t.id === id);
		if (!target) throw new Error("New browser tab no longer available");
		return target;
	}
}
