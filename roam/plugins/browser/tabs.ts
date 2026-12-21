import {
	CdpClient,
	type CdpLaunchOptions,
	type CdpTarget,
} from "./cdp-client.ts";
import type { BrowserMachine } from "./machine.ts";
import { Results } from "./results.ts";
import type { ElementRefs } from "./shared/cdp/types.ts";
import { sleep } from "./shared/cdp/timing.ts";
import { assertHttpUrl } from "./shared/cdp/url.ts";

import type { PaneTabs } from "./pane-tabs.ts";
export type Endpoint = {
	machine: BrowserMachine;
	pane: PaneTabs;
	url: string;
	timeoutMs: number;
	launch: CdpLaunchOptions;
};

export class Tabs {
	readonly results = new Results();
	readonly #owned = new Set<string>();
	readonly #elements = new Map<string, ElementRefs>();
	readonly #endpoint: Endpoint;
	#lifetime = new AbortController();
	#tail = Promise.resolve();
	#operations = new Map<AbortController, string>();
	constructor(endpoint: Endpoint) {
		this.#endpoint = endpoint;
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
		const previous = this.#tail;

		const turn = Promise.withResolvers<void>();
		this.#tail = previous.then(() => turn.promise);
		const ready = Promise.withResolvers<void>();
		const cancel = () => ready.reject(signal.reason);
		signal.addEventListener("abort", cancel, { once: true });
		void previous.then(ready.resolve);
		try {
			await ready.promise;
			signal.throwIfAborted();
			this.#endpoint.machine.check();
			if (ref) this.#endpoint.pane.allowed(ref);
			const client = new CdpClient(this.#endpoint.url, this.#endpoint.machine);
			client.setLaunchOptions(this.#endpoint.launch);
			client.setTimeoutMs(this.#endpoint.timeoutMs);
			try {
				return await operation(client, signal);
			} finally {
				client.disconnect();
				this.#endpoint.pane.finished(client);
			}
		} finally {
			signal.removeEventListener("abort", cancel);
			this.#operations.delete(controller);
			turn.resolve();
		}
	}

	requestInput(id: string) {
		this.#endpoint.pane.requestInput(id);
	}
	async list(client: CdpClient, signal: AbortSignal, query?: string) {
		const targets = await client.ensureRunning(signal);
		const live = new Set(targets.map((t) => t.id));
		for (const id of this.#owned) if (!live.has(id)) this.#owned.delete(id);
		for (const id of this.#elements.keys())
			if (!live.has(id)) this.#elements.delete(id);
		return targets
			.filter((t) =>
				query
					? (t.title + "\n" + t.url).toLowerCase().includes(query)
					: this.#endpoint.pane.has(t.id),
			)
			.map(({ id, title, url }) => ({
				ref_id: id,
				title,
				url,
				owned: this.#owned.has(id),
			}));
	}

	async open(client: CdpClient, url: string, signal: AbortSignal) {
		assertHttpUrl(url);
		await client.ensureRunning(signal);
		const ref_id = await client.createBackgroundTab(url, signal);
		this.#owned.add(ref_id);
		this.#endpoint.machine.check();
		this.#endpoint.pane.focus({ id: ref_id, url, title: "" }, client);
		const deadline = Date.now() + this.#endpoint.timeoutMs;
		try {
			while (Date.now() < deadline) {
				const target = (await this.#endpoint.pane.refresh(client, signal)).get(
					ref_id,
				);
				signal.throwIfAborted();
				if (target?.url && target.url !== "about:blank") {
					return { ref_id, url: target.url, owned: true };
				}
				await sleep(75, signal);
			}
			throw new Error("Timed out");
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
		if (!target) throw new Error("Unknown tab; run tabs for a current ref_id");
		return target;
	}

	async close(client: CdpClient, ref: string, signal: AbortSignal) {
		await this.target(client, ref, signal);
		await client.closeTab(ref, signal);
		this.#endpoint.machine.check();
		this.#endpoint.pane.closed(ref);
		this.#elements.delete(ref);
		this.#owned.delete(ref);
		return { closed: ref };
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
