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

export type Endpoint = {
	machine: BrowserMachine;
	focus: (tab: string, client: CdpClient) => void;
	finished: (client: CdpClient) => void;
	closed: (tab: string) => void;
	agentAllowed: () => void;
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
	#pending = 0;

	get pending() {
		return this.#pending ? this.#tail : undefined;
	}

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

	interrupt() {
		this.stop();
		this.#lifetime = new AbortController();
	}

	async run<T>(
		operation: (client: CdpClient, signal: AbortSignal) => Promise<T>,
		abort?: AbortSignal,
	) {
		const signal = abort
			? AbortSignal.any([abort, this.#lifetime.signal])
			: this.#lifetime.signal;
		signal.throwIfAborted();
		const previous = this.#tail;
		this.#pending++;
		const turn = Promise.withResolvers<void>();
		this.#tail = previous.then(() => turn.promise);
		const ready = Promise.withResolvers<void>();
		const cancel = () => ready.reject(signal.reason);
		signal.addEventListener("abort", cancel, { once: true });
		void previous.then(ready.resolve);
		try {
			await ready.promise;
			signal.throwIfAborted();
			this.#endpoint.agentAllowed();
			const client = new CdpClient(this.#endpoint.url, this.#endpoint.machine);
			client.setLaunchOptions(this.#endpoint.launch);
			client.setTimeoutMs(this.#endpoint.timeoutMs);
			try {
				return await operation(client, signal);
			} finally {
				client.disconnect();
				this.#endpoint.finished(client);
			}
		} finally {
			signal.removeEventListener("abort", cancel);
			this.#pending--;
			turn.resolve();
		}
	}

	async list(client: CdpClient, signal: AbortSignal) {
		const targets = await client.ensureRunning(signal);
		const live = new Set(targets.map((t) => t.id));
		for (const id of this.#owned) if (!live.has(id)) this.#owned.delete(id);
		for (const id of this.#elements.keys())
			if (!live.has(id)) this.#elements.delete(id);
		return targets.map(({ id, title, url }) => ({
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
		let focused = false;
		const deadline = Date.now() + this.#endpoint.timeoutMs;
		try {
			while (Date.now() < deadline) {
				const target = (await client.listTargets(signal)).find(
					(t) => t.id === ref_id,
				);
				signal.throwIfAborted();
				if (target && !focused) {
					this.#endpoint.focus(ref_id, client);
					focused = true;
				}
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
		const target = (await client.listTargets(signal)).find((t) => t.id === ref);
		if (!target) throw new Error("Unknown tab; run tabs for a current ref_id");
		return target;
	}

	async close(client: CdpClient, ref: string, signal: AbortSignal) {
		await this.target(client, ref, signal);
		await client.closeTab(ref, signal);
		this.#endpoint.closed(ref);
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
		await client.attach(await this.target(client, ref, signal), signal);
		signal.throwIfAborted();
		this.#endpoint.focus(ref, client);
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
