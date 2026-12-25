import type { CdpChannel } from "../cdp/transport.ts";
import { errorMessage } from "../cdp/types.ts";
import { requireDrawn } from "./drawing.ts";
import { type ArdiaSource, BROWSER, type SourceListener } from "./source.ts";
import type { ArdiaTab } from "./tab.ts";

/**
 * Who needs a tab. Each works on a line of its own: a picture keeps moving
 * while an agent's click hangs, and a dialog can be answered behind both.
 */
export type ArdiaRole = "agent" | "viewer" | "watcher";

export type ChannelOptions = {
	role: ArdiaRole;
	/** Speaks for this tab when a message names no session. */
	target?: string | undefined;
	receive(text: string): void;
	closed(): void;
};

type Held = Awaited<ReturnType<ArdiaBrowserSource>>;
type ArdiaBrowserSource = (
	role: ArdiaRole,
	target: string,
) => Promise<{
	source: ArdiaSource;
	release(listener: SourceListener): void;
}>;

/** What goes wrong in a tab nobody watches for dialogs yet. */
const NEEDS_WATCHER = new Set([
	"Page.enable",
	"Page.captureScreenshot",
	"Page.startScreencast",
	"Input.dispatchMouseEvent",
]);

type FindTab = (target: string) => Promise<ArdiaTab | undefined> | undefined;

type Tab = Held & {
	listener: SourceListener;
	/** The same tab on the watcher's line, listening for dialogs. */
	watcher: Promise<Held & { listener: SourceListener }> | undefined;
};

/** Translates between DevTools messages and Ardia's command. */
export class ArdiaChannel implements CdpChannel {
	readonly #options: ChannelOptions;
	readonly #source: ArdiaBrowserSource;
	readonly #ardiaTab: FindTab;
	readonly #released: () => void;
	readonly #tabs = new Map<string, Tab>();
	readonly #running = new Map<number, AbortController>();
	#browser: Promise<Held & { listener: SourceListener }> | undefined;
	#closed = false;

	constructor(
		options: ChannelOptions,
		source: ArdiaBrowserSource,
		ardiaTab: FindTab,
		released: () => void,
	) {
		this.#ardiaTab = ardiaTab;
		this.#options = options;
		this.#source = source;
		this.#released = released;
	}

	send(text: string) {
		const { id, method, params, sessionId } = JSON.parse(text) as {
			id: number;
			method: string;
			params?: Record<string, unknown>;
			sessionId?: string;
		};
		const running = new AbortController();
		this.#running.set(id, running);
		void this.#run(
			method,
			params ?? {},
			sessionId ?? this.#options.target,
			running.signal,
		)
			.then(
				(result) => this.#emit({ id, result }),
				(error: unknown) =>
					this.#emit({ id, error: { message: errorMessage(error) } }),
			)
			.finally(() => this.#running.delete(id));
	}

	cancel(id: number) {
		this.#running
			.get(id)
			?.abort(new Error("Nobody waits for this command any more"));
	}

	#emit(message: Record<string, unknown>) {
		if (!this.#closed) this.#options.receive(JSON.stringify(message));
	}

	async #run(
		method: string,
		params: Record<string, unknown>,
		session: string | undefined,
		signal: AbortSignal,
	): Promise<Record<string, unknown>> {
		if (session === undefined) {
			if (method === "Target.attachToTarget") {
				const target = String(params["targetId"]);
				await this.attach(target);
				return { sessionId: target };
			}
			if (method === "Target.detachFromTarget") {
				this.#detach(String(params["sessionId"]));
				return {};
			}
			this.#browser ??= this.#listen("watcher", BROWSER, undefined);
			const { source } = await this.#browser;
			return source.send(method, params, undefined, signal);
		}
		const tab = this.#tabs.get(session) ?? this.#embedding(session);
		if (!tab) throw new Error("Session with given id not found");
		const child = this.#tabs.has(session) ? undefined : session;
		// The command that opened a dialog holds this line until it is answered.
		if (method === "Page.handleJavaScriptDialog") {
			if (await this.#answerDialog(session, params)) return {};
			const { source } = (await tab.watcher) ?? tab;
			return source.send(method, params, undefined, signal);
		}
		if (!child && NEEDS_WATCHER.has(method)) await this.#watched(session, tab);
		if (method === "Page.captureScreenshot" && !child)
			await requireDrawn(tab.source, signal);
		const result = await tab.source.send(method, params, child, signal);
		// This is what makes Ardia treat a tab as an agent's.
		if (method === "Emulation.setDeviceMetricsOverride") {
			const ardiaTab = await this.#ardiaTab(session);
			await ardiaTab?.holdDialogs().catch(() => undefined);
		}
		if (this.#options.role === "agent") {
			// As in any browser, what a command caused is known before it answers.
			// Closing the tab ends it before that.
			await tab.source.catchUp().catch(() => undefined);
			if (method === "Target.setAutoAttach")
				tab.source.announceChildren(tab.listener);
		}
		return result;
	}

	async #answerDialog(target: string, params: Record<string, unknown>) {
		const text = params["promptText"];
		const tab = await this.#ardiaTab(target);
		return tab
			?.answerDialog(
				params["accept"] === true,
				typeof text === "string" ? text : undefined,
			)
			.catch(() => false);
	}

	async #watched(target: string, tab: Tab) {
		await tab.watcher;
		await this.#ardiaTab(target);
	}

	#embedding(child: string) {
		for (const tab of this.#tabs.values())
			if (tab.source.has(child)) return tab;
		return undefined;
	}

	async #listen(role: ArdiaRole, target: string, session: string | undefined) {
		const held = await this.#source(role, target);
		const listener: SourceListener = {
			event: ({ method, params, child }) =>
				this.#emit({
					method,
					params,
					...((child ?? session) && { sessionId: child ?? session }),
				}),
			gone: () => this.#gone(target),
		};
		held.source.add(listener);
		if (this.#closed) held.release(listener);
		return { ...held, listener };
	}

	async attach(target: string) {
		if (this.#tabs.has(target)) return;
		const { role } = this.#options;
		const session = target === this.#options.target ? undefined : target;
		const held = await this.#listen(role, target, session);
		if (this.#closed) throw new Error("Ardia's connection is closed");
		const watcher = role === "watcher" ? undefined : this.#watch(target);
		watcher?.catch(() => undefined);
		this.#tabs.set(target, { ...held, watcher });
		try {
			await held.source.ready();
		} catch (error) {
			this.#detach(target);
			throw error;
		}
	}

	/** Only a line that listened before a dialog opened can answer it. */
	async #watch(target: string) {
		const held = await this.#source("watcher", target);
		const listener: SourceListener = { event() {}, gone() {} };
		held.source.add(listener);
		if (this.#closed) held.release(listener);
		await Promise.all([
			this.#ardiaTab(target),
			held.source
				.send("Page.enable", {}, undefined, AbortSignal.timeout(5_000))
				.catch(() => undefined),
		]);
		return { ...held, listener };
	}

	#detach(target: string) {
		const tab = this.#tabs.get(target);
		if (!tab) return;
		this.#tabs.delete(target);
		tab.release(tab.listener);
		void tab.watcher?.then(
			({ release, listener }) => release(listener),
			() => undefined,
		);
	}

	#gone(target: string) {
		if (this.#closed) return;
		if (target === BROWSER || target === this.#options.target) {
			this.close();
			this.#options.closed();
			return;
		}
		this.#detach(target);
		this.#emit({
			method: "Target.detachedFromTarget",
			params: { sessionId: target, targetId: target },
		});
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
		for (const running of this.#running.values()) running.abort();
		for (const target of [...this.#tabs.keys()]) this.#detach(target);
		void this.#browser?.then(
			({ release, listener }) => release(listener),
			() => undefined,
		);
		this.#released();
	}
}
