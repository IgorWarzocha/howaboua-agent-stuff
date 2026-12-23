import type { PaneTabs, OpenDialog } from "../pane/registry.ts";
import type { Profile } from "../contract.ts";
import { sleep } from "../shared/cdp/timing.ts";
import type { CdpClient } from "./cdp-client.ts";

type Listener = { client: CdpClient; ready: Promise<unknown> };
/** A tab that is already stuck never confirms that we are listening. */
const READY_MS = 1_500;

/**
 * Listens for dialogs in the session's tabs. A page that opens one while nobody
 * listens is stuck for good: a client that connects later can't answer it.
 */
export class DialogListeners {
	readonly #listeners = new Map<string, Listener>();
	readonly #pane: PaneTabs;
	readonly #connect: (profile: Profile) => CdpClient;
	readonly #stop: () => void;

	constructor(pane: PaneTabs, connect: (profile: Profile) => CdpClient) {
		this.#pane = pane;
		this.#connect = connect;
		this.#stop = pane.watch(() => this.#sync());
		this.#sync();
	}

	#sync() {
		for (const [id, { client }] of this.#listeners)
			if (!this.#pane.has(id)) {
				this.#listeners.delete(id);
				client.disconnect();
			}
		for (const id of this.#pane.ids())
			if (!this.#listeners.has(id)) this.#listen(id);
	}

	#listen(id: string) {
		let client: CdpClient;
		try {
			client = this.#connect(this.#pane.profile(id) ?? "agent");
		} catch {
			// The machine is going away, and its tabs with it.
			return;
		}
		const listener: Listener = {
			client,
			ready: this.#attach(id, client).catch(() => {
				// The next change to the session's tabs tries again.
				client.disconnect();
				if (this.#listeners.get(id) === listener) this.#listeners.delete(id);
			}),
		};
		this.#listeners.set(id, listener);
	}

	async #attach(id: string, client: CdpClient) {
		const target = (await client.listTargets()).find((page) => page.id === id);
		if (!target || !this.#pane.has(id)) throw new Error("Tab closed");
		client.setHandlers({
			onClose: () => {
				if (this.#listeners.get(id)?.client !== client) return;
				this.#listeners.delete(id);
				this.#pane.dialog(id, undefined);
			},
		});
		await client.attach(target);
		const { connection } = client;
		connection.onEvent("Page.javascriptDialogOpening", (event) => {
			const { type, message, defaultPrompt } = event;
			this.#pane.dialog(id, {
				type: type as OpenDialog["type"],
				message: String(message ?? ""),
				value: String(defaultPrompt ?? ""),
				answer: (accept, text) =>
					client.send("Page.handleJavaScriptDialog", {
						accept,
						...(text !== undefined && { promptText: text }),
					}),
			});
		});
		connection.onEvent("Page.javascriptDialogClosed", () =>
			this.#pane.dialog(id, undefined),
		);
		await client.send("Page.enable");
	}

	/** Resolves once a dialog in the tab would be heard. */
	async ready(id: string, signal?: AbortSignal) {
		await Promise.race([
			this.#listeners.get(id)?.ready,
			sleep(READY_MS, signal),
		]);
	}

	close() {
		this.#stop();
		const open = [...this.#listeners.values()];
		this.#listeners.clear();
		for (const { client } of open) client.disconnect();
	}
}
