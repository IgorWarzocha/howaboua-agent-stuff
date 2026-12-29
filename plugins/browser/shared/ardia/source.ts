import { sleep } from "../cdp/timing.ts";
import { asRecord, errorMessage } from "../cdp/types.ts";
import {
	type ArdiaEvent,
	awaitedEvent,
	commandResult,
	listedEvents,
} from "./answer.ts";
import type { ArdiaLine } from "./line.ts";

/** Ardia's name for the browser itself, next to the ids of its tabs. */
export const BROWSER = "browser";

export type ArdiaMessage = {
	method: string;
	params: Record<string, unknown>;
	/** A cross-site frame's own session. */
	child: string | undefined;
};

export interface SourceListener {
	event(message: ArdiaMessage): void;
	/** The tab closed, or Ardia let go of it. */
	gone(): void;
}

const WAIT = "60s";
const QUALITY_STEPS = [70, 50, 30];

/** One tab, or the browser itself, as one line sees it. */
export class ArdiaSource {
	readonly #line: ArdiaLine;
	readonly #target: string;
	readonly #listeners = new Set<SourceListener>();
	/** Announcements of the frames Ardia attached to, by their session. */
	readonly #children = new Map<string, ArdiaMessage>();
	readonly #attached: Promise<unknown>;
	readonly #listening = new AbortController();
	#since = 0;
	#stopped = false;
	#screencast: Record<string, unknown> | undefined;

	constructor(line: ArdiaLine, target: string) {
		this.#line = line;
		this.#target = target;
		// Events only flow once a command gave this line its session on the tab.
		this.#attached = line.cdp([
			target === BROWSER ? "Browser.getVersion" : "Target.getTargetInfo",
			"--target",
			target,
		]);
		void this.#attached.then(
			() => this.#listen(),
			() => this.stop(),
		);
	}

	get stopped() {
		return this.#stopped;
	}

	get used() {
		return this.#listeners.size > 0;
	}

	async ready() {
		await this.#attached;
	}

	add(listener: SourceListener) {
		this.#listeners.add(listener);
	}

	delete(listener: SourceListener) {
		this.#listeners.delete(listener);
	}

	has(child: string) {
		return this.#children.has(child);
	}

	async send(
		method: string,
		params: Record<string, unknown>,
		child: string | undefined,
		signal: AbortSignal,
	) {
		await this.#attached;
		signal.throwIfAborted();
		if (method === "Page.startScreencast") this.#screencast = params;
		if (method === "Page.stopScreencast") this.#screencast = undefined;
		const result = await this.#command(method, params, child, signal);
		if (method === "Target.getTargets" && Array.isArray(result["targetInfos"]))
			// Ardia never lets anyone into its own pages.
			result["targetInfos"] = result["targetInfos"].filter(
				(info) => !String(asRecord(info)["url"]).startsWith("ardia://"),
			);
		return result;
	}

	async #command(
		method: string,
		params: Record<string, unknown>,
		child?: string,
		signal?: AbortSignal,
	) {
		return commandResult(
			await this.#line.cdp(
				[
					method,
					"--params",
					JSON.stringify(params),
					...(child ? ["--cdp-session", child] : ["--target", this.#target]),
					// Our caller decides how long to wait, and cancels.
					"--timeout",
					"150s",
				],
				signal,
			),
		);
	}

	/** Hands over everything that happened so far. */
	async catchUp() {
		const text = await this.#line.cdp([
			"events",
			"--target",
			this.#target,
			"--since",
			String(this.#since),
			"--limit",
			"1000",
		]);
		for (const event of listedEvents(text)) this.#deliver(event);
	}

	/** Frames announced before `listener` asked for them. */
	announceChildren(listener: SourceListener) {
		for (const announcement of this.#children.values())
			listener.event(announcement);
	}

	async #listen() {
		while (!this.#stopped) {
			try {
				const text = await this.#line.cdp(
					[
						"wait",
						"*",
						"--target",
						this.#target,
						"--since",
						String(this.#since),
						"--timeout",
						WAIT,
					],
					this.#listening.signal,
				);
				// A single event doesn't say which frame it came from.
				if (this.#children.size) await this.catchUp();
				else this.#deliver(awaitedEvent(text));
			} catch (error) {
				if (this.#stopped) return;
				if (/^No \S+ event came/.test(errorMessage(error))) continue;
				this.stop();
			}
		}
	}

	#deliver({ seq, method, sessionId, params }: ArdiaEvent) {
		if (this.#stopped || seq <= this.#since) return;
		this.#since = seq;
		const child =
			sessionId && this.#children.has(sessionId) ? sessionId : undefined;
		const message = { method, params, child };
		if (method === "Page.screencastFrame" && params["truncated"]) {
			void this.#lowerQuality();
			return;
		}
		const session = String(params["sessionId"] ?? "");
		if (method === "Target.attachedToTarget")
			this.#children.set(session, message);
		for (const listener of [...this.#listeners]) listener.event(message);
		if (method === "Target.detachedFromTarget") this.#children.delete(session);
	}

	/** Ardia drops frames over a million characters, and the picture with them. */
	async #lowerQuality() {
		const current = this.#screencast;
		if (!current) return;
		const quality = QUALITY_STEPS.find(
			(step) => step < Number(current["quality"] ?? 100),
		);
		if (!quality) return;
		const next = { ...current, quality };
		this.#screencast = next;
		await this.#command("Page.stopScreencast", {}).catch(() => undefined);
		if (this.#screencast === next)
			await this.#command("Page.startScreencast", next).catch(() => undefined);
	}

	stop() {
		if (this.#stopped) return;
		this.#stopped = true;
		for (const listener of [...this.#listeners]) listener.gone();
		this.#listeners.clear();
	}

	/** Lets go of the tab, and of everything that was changed for it. */
	async release() {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#listening.abort();
		await Promise.race([
			this.#line.cdp(["reset", "--target", this.#target]),
			sleep(5_000),
		]).catch(() => undefined);
	}
}
