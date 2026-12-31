import type { AgentPresence, Profile } from "../contract.ts";
import type { CdpClient } from "../machine/cdp-client.ts";
import type { CdpTarget } from "../machine/control.ts";
import { SerialQueue } from "../shared/cdp/serial.ts";
import { Results } from "./results.ts";
import { ElementRefs } from "../shared/cdp/refs.ts";
import { assertOpenUrl, waitForOpenedTarget } from "../shared/cdp/pages.ts";

import type { PaneTabs } from "../pane/registry.ts";
type Endpoint = {
	/** Throws once the machine is no longer available here. */
	check: () => void;
	client: (profile: Profile) => CdpClient;
	allowUser: () => boolean;
	pane: PaneTabs;
	/** Resolves once a dialog in the tab would be heard. */
	listening: (tab: string, signal: AbortSignal) => Promise<void>;
	conversation: string;
};
const OPEN_TIMEOUT_MS = 15_000;

export class Tabs {
	readonly results = new Results();
	readonly #owned = new Set<string>();
	/** Tabs this conversation was told about, and whose they are. */
	readonly #listed = new Map<string, { profile: Profile; url: string }>();
	readonly #elements = new Map<string, ElementRefs>();
	readonly #endpoint: Endpoint;
	/** What people see beside the agent's cursor. */
	name = "";
	#lifetime = new AbortController();
	readonly #queue = new SerialQueue();
	#operations = new Map<AbortController, string>();
	constructor(endpoint: Endpoint) {
		this.#endpoint = endpoint;
		for (const id of endpoint.pane.openedBy(endpoint.conversation))
			this.#owned.add(id);
	}

	rememberListed(pages: readonly unknown[], profile: Profile) {
		for (const page of pages) {
			if (
				page &&
				typeof page === "object" &&
				"ref_id" in page &&
				typeof page.ref_id === "string"
			)
				this.#listed.set(page.ref_id, {
					profile,
					url:
						"url" in page && typeof page.url === "string"
							? (URL.parse(page.url)?.origin ?? "")
							: "",
				});
		}
	}

	// Never expand a prefix against undisclosed tabs on the machine.
	// Resolve before queuing so takeover and element refs use the same full ID.
	resolveRef(ref: string) {
		return Tabs.#resolveRef(ref, this.#endpoint.pane, this);
	}

	static lookup(ref: string, pane: PaneTabs, tabs?: Tabs) {
		const id = Tabs.#resolveRef(ref, pane, tabs);
		return pane.info(id) ?? (tabs && tabs.#listed.get(id));
	}

	static #resolveRef(ref: string, pane: PaneTabs, tabs?: Tabs) {
		const ids = new Set(pane.ids());
		if (tabs) for (const id of tabs.#listed.keys()) ids.add(id);
		if (ids.has(ref)) return ref;
		const prefix = ref.toUpperCase();
		const matches = [...ids].filter((id) =>
			id.toUpperCase().startsWith(prefix),
		);
		if (matches.length > 1)
			throw new Error("Ambiguous tab prefix; use the full ref_id");
		return matches[0] ?? ref;
	}

	/** Whose tab it is. A tab this conversation never saw has no owner here. */
	profile(ref: string) {
		const profile =
			this.#endpoint.pane.profile(ref) ?? this.#listed.get(ref)?.profile;
		if (!profile) throw new Error("Unknown tab; run tabs for a current ref_id");
		return profile;
	}

	#allow(profile: Profile) {
		if (profile === "user" && !this.#endpoint.allowUser())
			throw new Error(
				'The user doesn’t share their own browser. Use profile "agent" or "private", or request access via pi__things__workspace__request with kind "howaboua.browser.settings" and prefill { input: { allowUser: true } }.',
			);
	}

	detach(ref?: string) {
		if (ref) this.#elements.delete(ref);
		else this.#elements.clear();
	}

	stop() {
		this.#lifetime.abort();
	}

	interrupt(id: string, by: string) {
		for (const [controller, ref] of this.#operations)
			if (id === ref)
				controller.abort(
					new Error(
						by + " took control of this tab. Check the result before retrying.",
					),
				);
	}
	async run<T>(
		profile: Profile,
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
		const { check, client: connect, pane, conversation } = this.#endpoint;
		try {
			return await this.#queue.run(async () => {
				check();
				this.#allow(profile);
				if (ref) pane.allowed(ref, conversation);
				const client = connect(profile);
				this.#entered = false;
				client.setHandlers({
					onPointer: (x, y, pressed) => pane.point(conversation, x, y, pressed),
				});
				try {
					return await operation(client, signal);
				} finally {
					client.disconnect();
					if (this.#entered) pane.paused(conversation);
				}
			}, signal);
		} finally {
			this.#operations.delete(controller);
		}
	}
	#entered = false;

	#enter(
		page: Pick<CdpTarget, "id" | "title" | "url">,
		profile: Profile,
		action: AgentPresence["action"],
		context?: string,
	) {
		const { pane, conversation } = this.#endpoint;
		pane.enter(
			conversation,
			this.name,
			page,
			{
				profile,
				context,
				...(this.#owned.has(page.id) && { by: conversation }),
			},
			action,
		);
		this.#entered = true;
	}

	/** Shows where the agent is about to type. */
	point(x: number, y: number) {
		this.#endpoint.pane.point(this.#endpoint.conversation, x, y);
	}
	/** Someone is watching this tab. */
	viewed(ref: string) {
		return this.#endpoint.pane.viewed(ref);
	}

	requestInput(id: string) {
		this.#endpoint.pane.requestInput(id, this.#endpoint.conversation);
		return (
			this.#endpoint.pane.info(id) ?? {
				title: "",
				url: "",
				profile: "agent" as Profile,
			}
		);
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
		// The other browser's tabs aren't in this list.
		const mine = (id: string) =>
			((this.#endpoint.pane.profile(id) ?? this.#listed.get(id)?.profile) !==
				"user") ===
			client.browser.own;
		for (const id of [...this.#listed.keys()])
			if (mine(id) && !live.has(id)) this.#listed.delete(id);
		for (const id of [...this.#owned])
			if (mine(id) && !live.has(id)) this.#owned.delete(id);
		for (const id of [...this.#elements.keys()])
			if (mine(id) && !live.has(id)) this.#elements.delete(id);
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

	async open(
		client: CdpClient,
		url: string,
		profile: Profile,
		signal: AbortSignal,
	) {
		assertOpenUrl(url);
		await client.ensureRunning(signal);
		const { id: ref_id, context } = await client.createBackgroundTab(
			url,
			signal,
			profile === "private"
				? { context: this.#endpoint.pane.context() }
				: undefined,
		);
		this.#owned.add(ref_id);
		this.#endpoint.check();
		this.#enter({ id: ref_id, url, title: "" }, profile, "opening", context);
		try {
			const opened = await waitForOpenedTarget(
				url,
				async () =>
					(await this.#endpoint.pane.refresh(client, signal)).get(ref_id)?.url,
				OPEN_TIMEOUT_MS,
				signal,
			);
			return { ref_id, url: opened, owned: true, profile };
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
		this.#endpoint.check();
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
		action: AgentPresence["action"],
		render = false,
	) {
		const target = await this.target(client, ref, signal);
		await client.attach(target, signal);
		signal.throwIfAborted();
		this.#enter(target, this.profile(ref), action);
		await this.#endpoint.listening(ref, signal);
		const dialog = await this.#endpoint.pane.dismiss(ref);
		if (render && this.#owned.has(ref))
			await client.send(
				"Emulation.setFocusEmulationEnabled",
				{ enabled: true },
				signal,
			);
		let elements = this.#elements.get(ref);
		if (!elements) {
			elements = new ElementRefs();
			this.#elements.set(ref, elements);
		}
		return { elements, dialogs: dialog ? [dialog] : [] };
	}
}
