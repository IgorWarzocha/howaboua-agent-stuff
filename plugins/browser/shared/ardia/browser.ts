import { waitForTurn } from "../cdp/serial.ts";
import { sleep } from "../cdp/timing.ts";
import type { CdpChannel } from "../cdp/transport.ts";
import { errorMessage } from "../cdp/types.ts";
import {
	ArdiaChannel,
	type ArdiaRole,
	type ChannelOptions,
} from "./channel.ts";
import { ArdiaLine, type StartArdia } from "./line.ts";
import { ArdiaSource, BROWSER, type SourceListener } from "./source.ts";
import { ArdiaTab } from "./tab.ts";

/** How long the first command may wait before we say what it waits for. */
const PROMPT_MS = 12_000;
/** Without this, asking again would show the person the same question again. */
const REFUSED_MS = 20_000;
const IDLE_MS = 60_000;

const ALLOW =
	"Ask the user to choose Always Allow for ardia-core in Ardia, then try again";

const WAITING =
	"Ardia hasn't answered yet and may be asking the user for permission. " +
	ALLOW;

/** Ardia isn't open. */
export class ArdiaClosedError extends Error {}

type Line = {
	line: ArdiaLine;
	sources: Map<string, ArdiaSource>;
	/** Tabs being let go. They have to be gone before someone takes them again. */
	releasing: Map<string, Promise<void>>;
};

/** The person's own Ardia, spoken to through its command. */
export class ArdiaBrowser {
	readonly #start: StartArdia;
	readonly #session = "browser-" + Math.random().toString(36).slice(2, 10);
	readonly #lines = new Map<ArdiaRole, Promise<Line>>();
	readonly #tabs = new Map<string, Promise<ArdiaTab | undefined>>();
	readonly #releasing = new Set<Promise<unknown>>();
	readonly #channels = new Set<CdpChannel>();
	#allowed: Promise<void> | undefined;
	#refused: { error: Error; until: number } | undefined;
	#idle: ReturnType<typeof setTimeout> | undefined;

	constructor(start: StartArdia) {
		this.#start = start;
	}

	/** Resolves once Ardia lets us in. The person may have to say so first. */
	async allowed(signal?: AbortSignal) {
		if (this.#refused && Date.now() < this.#refused.until)
			throw this.#refused.error;
		this.#allowed ??= this.#ask();
		const waiting = new AbortController();
		try {
			await Promise.race([
				this.#allowed,
				sleep(
					PROMPT_MS,
					signal ? AbortSignal.any([signal, waiting.signal]) : waiting.signal,
				).then(
					() => {
						throw new Error(WAITING);
					},
					(reason: unknown) => {
						throw reason instanceof DOMException &&
							reason.name === "TimeoutError"
							? new Error(WAITING)
							: reason;
					},
				),
			]);
		} finally {
			waiting.abort();
		}
	}

	#ask() {
		const asking = this.#line("watcher")
			.then(({ line }) => line.cdp(["Browser.getVersion", "--target", BROWSER]))
			.then(
				() => undefined,
				(error: unknown) => {
					void this.close();
					const message = errorMessage(error);
					if (/didn't let this program|refused/i.test(message)) {
						const refused = new Error(message + ". " + ALLOW);
						this.#refused = { error: refused, until: Date.now() + REFUSED_MS };
						throw refused;
					}
					throw new ArdiaClosedError(message);
				},
			);
		asking.catch(() => undefined);
		return asking;
	}

	/** One command for the browser itself. */
	async command(
		method: string,
		params: Record<string, unknown> = {},
		signal?: AbortSignal,
	) {
		await this.allowed(signal);
		const { source } = await this.#source("watcher", BROWSER);
		this.#rest();
		return source.send(
			method,
			params,
			undefined,
			signal ?? AbortSignal.timeout(15_000),
		);
	}

	/** A DevTools connection. */
	async open(
		options: ChannelOptions,
		signal?: AbortSignal,
	): Promise<CdpChannel> {
		await this.allowed(signal);
		clearTimeout(this.#idle);
		const channel = new ArdiaChannel(
			options,
			(role, target) => this.#source(role, target),
			(target) => this.#tabs.get(target),
			() => {
				this.#channels.delete(channel);
				this.#rest();
			},
		);
		this.#channels.add(channel);
		try {
			signal?.throwIfAborted();
			if (options.target)
				await waitForTurn(channel.attach(options.target), signal);
			signal?.throwIfAborted();
			return channel;
		} catch (error) {
			channel.close();
			throw error;
		}
	}

	/** Starting over takes a moment, so keep the lines for whoever is next. */
	#rest() {
		clearTimeout(this.#idle);
		if (this.#channels.size) return;
		this.#idle = setTimeout(() => void this.close(), IDLE_MS);
		(this.#idle as { unref?(): void }).unref?.();
	}

	#line(role: ArdiaRole): Promise<Line> {
		const known = this.#lines.get(role);
		if (known) return known;
		const opening = ArdiaLine.open(
			this.#start,
			this.#session + "-" + role,
		).then((line) => {
			const opened: Line = { line, sources: new Map(), releasing: new Map() };
			line.onLost(() => {
				if (this.#lines.get(role) === opening) this.#lines.delete(role);
				if (role === "watcher") this.#allowed = undefined;
				for (const source of opened.sources.values()) source.stop();
			});
			return opened;
		});
		this.#lines.set(role, opening);
		opening.catch(() => {
			if (this.#lines.get(role) === opening) this.#lines.delete(role);
		});
		return opening;
	}

	async #source(role: ArdiaRole, target: string) {
		const { sources, releasing, line } = await this.#line(role);
		await releasing.get(target);
		let source = sources.get(target);
		if (!source || source.stopped) {
			source = new ArdiaSource(line, target);
			sources.set(target, source);
			if (role === "watcher" && target !== BROWSER)
				this.#tabs.set(target, this.#tab(target));
		}
		const held = source;
		return {
			source: held,
			release: (listener: SourceListener) => {
				held.delete(listener);
				if (held.used || sources.get(target) !== held || target === BROWSER)
					return;
				sources.delete(target);
				const gone = Promise.all([
					held.release(),
					role === "watcher" && this.#releaseTab(target),
				]).then(() => {
					if (releasing.get(target) === gone) releasing.delete(target);
				});
				releasing.set(target, gone);
			},
		};
	}

	/** Every tab in use has a watcher, so its life follows the watcher's. */
	async #tab(target: string) {
		try {
			const tab = await ArdiaTab.find(this.#start, target);
			await tab?.holdDialogs();
			return tab;
		} catch {
			// An older Ardia. DevTools does the rest.
			return undefined;
		}
	}

	async #releaseTab(target: string) {
		const tab = this.#tabs.get(target);
		this.#tabs.delete(target);
		const released = tab?.then((tab) => tab?.release()).catch(() => undefined);
		if (!released) return;
		this.#releasing.add(released);
		await released;
		this.#releasing.delete(released);
	}

	/** Leaves every tab as it was, and nothing of ours running. */
	async close() {
		clearTimeout(this.#idle);
		this.#allowed = undefined;
		for (const target of [...this.#tabs.keys()]) void this.#releaseTab(target);
		const lines = [...this.#lines.values()];
		this.#lines.clear();
		await Promise.all([
			...this.#releasing,
			...lines.map((line) =>
				line.then(
					({ line }) => line.end(),
					() => undefined,
				),
			),
		]);
	}
}
