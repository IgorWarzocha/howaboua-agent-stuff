import { CdpClient, type CdpTarget } from "../machine/cdp-client.ts";
import type { BrowserMachine } from "../machine/machine.ts";
import type { Config } from "../machine/routing.ts";
import { SerialQueue } from "../shared/cdp/serial.ts";
import { Results } from "./results.ts";
import type { ElementRefs } from "../shared/cdp/types.ts";
import { assertOpenUrl, waitForOpenedTarget } from "../shared/cdp/pages.ts";

import type { PaneTabs } from "../pane/registry.ts";
type Endpoint = {
	machine: BrowserMachine;
	pane: PaneTabs;
	config: Config;
};

export class Tabs {
	readonly results = new Results();
	readonly #owned = new Set<string>();
	readonly #listed = new Set<string>();
	readonly #elements = new Map<string, ElementRefs>();
	readonly #endpoint: Endpoint;
	#lifetime = new AbortController();
	readonly #queue = new SerialQueue();
	#operations = new Map<AbortController, string>();
	constructor(endpoint: Endpoint) {
		this.#endpoint = endpoint;
	}

	rememberListed(pages: readonly unknown[]) {
		for (const page of pages) {
			if (
				page &&
				typeof page === "object" &&
				"ref_id" in page &&
				typeof page.ref_id === "string"
			)
				this.#listed.add(page.ref_id);
		}
	}

	// Never expand a prefix against undisclosed tabs on the machine.
	// Resolve before queuing so takeover and element refs use the same full ID.
	resolveRef(ref: string) {
		const ids = new Set([...this.#endpoint.pane.ids(), ...this.#listed]);
		if (ids.has(ref)) return ref;
		const prefix = ref.toUpperCase();
		const matches = [...ids].filter((id) =>
			id.toUpperCase().startsWith(prefix),
		);
		if (matches.length > 1)
			throw new Error("Ambiguous tab prefix; use the full ref_id");
		return matches[0] ?? ref;
	}

	detach(ref?: string) {
		if (ref) this.#elements.delete(ref);
		else this.#elements.clear();
	}

	stop() {
		this.#lifetime.abort();
	}

	interrupt(id: string) {
		for (const [controller, ref] of this.#operations)
			if (id === ref)
				controller.abort(
					new Error(
						"A person took control of this tab. Check the result before retrying.",
					),
				);
	}
	async run<T>(
		ref: string | undefined,
		operation: (client: CdpClient, signal: AbortSignal) => Promise<T>,
		abort?: AbortSignal,
	) {
		const controller = new AbortController();
		const signal = AbortSignal.any([
			this.#lifetime.signal,
			controller.signal,
			...(abort ? [abort] : []),
		]);
		signal.throwIfAborted();
		if (ref) this.#operations.set(controller, ref);
		try {
			return await this.#queue.run(async () => {
				this.#endpoint.machine.check();
				if (ref) this.#endpoint.pane.allowed(ref);
				const client = new CdpClient(
					this.#endpoint.config.url,
					this.#endpoint.machine,
				);
				client.setLaunchOptions(this.#endpoint.config.launch);
				client.setTimeoutMs(this.#endpoint.config.timeoutMs);
				try {
					return await operation(client, signal);
				} finally {
					client.disconnect();
					this.#endpoint.pane.finished(client);
				}
			}, signal);
		} finally {
			this.#operations.delete(controller);
		}
	}

	requestInput(id: string) {
		this.#endpoint.pane.requestInput(id);
	}
	async list(client: CdpClient, signal: AbortSignal, searchAll: boolean) {
		const targets = await client.ensureRunning(signal);
		const pages = targets.filter((page) => !page.url.startsWith("chrome://"));
		// Descendants can precede their openers, or outlive them between lists.
		let previous: number;
		do {
			previous = this.#owned.size;
			for (const page of pages)
				if (page.openerId && this.#owned.has(page.openerId))
					this.#owned.add(page.id);
		} while (previous !== this.#owned.size);
		const live = new Set(targets.map((t) => t.id));
		for (const id of this.#listed) if (!live.has(id)) this.#listed.delete(id);
		for (const id of this.#owned) if (!live.has(id)) this.#owned.delete(id);
		for (const id of this.#elements.keys())
			if (!live.has(id)) this.#elements.delete(id);
		return pages
			.filter(
				(t) =>
					searchAll || this.#endpoint.pane.has(t.id) || this.#owned.has(t.id),
			)
			.map(({ id, title, url }) => ({
				ref_id: id,
				title,
				url,
				owned: this.#owned.has(id),
			}));
	}

	async open(client: CdpClient, url: string, signal: AbortSignal) {
		assertOpenUrl(url);
		await client.ensureRunning(signal);
		const ref_id = await client.createBackgroundTab(url, signal);
		this.#owned.add(ref_id);
		this.#endpoint.machine.check();
		this.#endpoint.pane.focus({ id: ref_id, url, title: "" }, client);
		try {
			const opened = await waitForOpenedTarget(
				url,
				async () =>
					(await this.#endpoint.pane.refresh(client, signal)).get(ref_id)?.url,
				this.#endpoint.config.timeoutMs,
				signal,
			);
			return { ref_id, url: opened, owned: true };
		} catch (error) {
			throw new Error(
				"Opened " + ref_id + "; check tabs before retrying: " + String(error),
			);
		}
	}

	async target(
		client: CdpClient,
		ref: string,
		signal: AbortSignal,
	): Promise<CdpTarget> {
		const target = (await this.#endpoint.pane.refresh(client, signal)).get(ref);
		if (!target || target.url.startsWith("chrome://"))
			throw new Error("Unknown tab; run tabs for a current ref_id");
		return target;
	}

	async close(client: CdpClient, ref: string, signal: AbortSignal) {
		await this.target(client, ref, signal);
		await client.closeTab(ref, signal);
		this.#endpoint.machine.check();
		this.#endpoint.pane.closed(ref);
		this.#elements.delete(ref);
		this.#owned.delete(ref);
		this.#listed.delete(ref);
		return ref;
	}

	async attach(
		client: CdpClient,
		ref: string,
		signal: AbortSignal,
		render = false,
	) {
		const target = await this.target(client, ref, signal);
		await client.attach(target, signal);
		signal.throwIfAborted();
		this.#endpoint.pane.focus(target, client);
		if (render && this.#owned.has(ref))
			await client.send(
				"Emulation.setFocusEmulationEnabled",
				{ enabled: true },
				signal,
			);
		let elements = this.#elements.get(ref);
		if (!elements) {
			elements = new Map();
			this.#elements.set(ref, elements);
		}
		return elements;
	}
}
