// Chrome DevTools Protocol client with optional browser launch and configurable timeouts.

import type { CdpConnection } from "./shared/cdp/types.ts";
import type { BrowserMachine, Channel } from "./machine.ts";
import { setTimeout as delay } from "node:timers/promises";

export type CdpTarget = {
	readonly id: string;
	readonly title: string;
	readonly url: string;
	readonly type: string;
	readonly webSocketDebuggerUrl?: string;
};

export type CdpLaunchOptions = {
	readonly command: string;
	readonly profileDirectory: string;
	readonly headless: boolean;
};

type PendingCall = {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	cleanup: () => void;
};

export class CdpClient {
	#baseUrl: string;
	#ws: Channel | undefined;
	readonly #machine: BrowserMachine;
	#seq = 0;
	#lifetime = new AbortController();
	#pending = new Map<number, PendingCall>();
	#targetId: string | undefined;
	#lastFrameAt = 0;
	#trailing: ReturnType<typeof setTimeout> | undefined;
	#minFrameIntervalMs = 250;
	#timeoutMs = 15_000;
	#launch: CdpLaunchOptions = {
		command: "",
		profileDirectory: "",
		headless: false,
	};
	#onFrame:
		| ((frame: {
				dataUrl: string;
				width: number;
				height: number;
				timestamp: number;
		  }) => void)
		| undefined;
	#onClose: (() => void) | undefined;
	#onPointer: ((x: number, y: number) => void) | undefined;

	constructor(baseUrl: string, machine: BrowserMachine) {
		this.#machine = machine;
		this.#baseUrl = baseUrl.replace(/\/+$/, "");
	}

	readonly #events = new EventTarget();
	// One target per socket; the shared actions also support multiplexed CDP.
	readonly connection: CdpConnection = {
		send: (method, params, _session, signal) =>
			this.send(method, params, signal),
		onEvent: (method, handler) => {
			const listen = (event: Event) =>
				handler((event as CustomEvent<unknown>).detail, this.#targetId);
			this.#events.addEventListener(method, listen);
			return () => this.#events.removeEventListener(method, listen);
		},
		waitForEvent: (method, timeout = this.#timeoutMs, signal) => {
			const wait = Promise.withResolvers<unknown>();
			const end = AbortSignal.any([
				this.#lifetime.signal,
				AbortSignal.timeout(timeout),
				...(signal ? [signal] : []),
			]);
			const abort = () => wait.reject(end.reason);
			const off = this.connection.onEvent(method, wait.resolve);
			if (end.aborted) abort();
			else end.addEventListener("abort", abort, { once: true });
			const promise = wait.promise.finally(() => {
				off();
				end.removeEventListener("abort", abort);
			});
			// Navigation may still be awaiting the command acknowledgement.
			void promise.catch(() => undefined);
			return { promise, cancel: () => wait.resolve(undefined) };
		},
	};

	get targetId(): string | undefined {
		return this.#targetId;
	}

	get connected(): boolean {
		return this.#ws !== undefined;
	}

	setFps(fps: number): void {
		this.#minFrameIntervalMs = Math.max(
			100,
			Math.round(1000 / Math.max(1, Math.min(10, fps))),
		);
	}

	setTimeoutMs(timeoutMs: number): void {
		this.#timeoutMs = Math.max(1000, Math.min(120_000, Math.trunc(timeoutMs)));
	}

	setLaunchOptions(options: CdpLaunchOptions): void {
		this.#launch = options;
	}

	setHandlers(handlers: {
		onFrame?: (frame: {
			dataUrl: string;
			width: number;
			height: number;
			timestamp: number;
		}) => void;
		onClose?: () => void;
		onPointer?: (x: number, y: number) => void;
	}): void {
		this.#onFrame = handlers.onFrame;
		this.#onClose = handlers.onClose;
		this.#onPointer = handlers.onPointer;
	}

	#requestSignal(signal?: AbortSignal) {
		return AbortSignal.any([
			this.#lifetime.signal,
			AbortSignal.timeout(this.#timeoutMs),
			...(signal ? [signal] : []),
		]);
	}

	async ensureRunning(signal?: AbortSignal): Promise<CdpTarget[]> {
		const startup = this.#requestSignal(signal);
		try {
			return await this.listTargets(startup);
		} catch (probeErr) {
			startup.throwIfAborted();
			const command = this.#launch.command.trim();
			if (!command) throw probeErr;
			const parsed = URL.parse(this.#baseUrl);
			if (
				!parsed ||
				!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)
			) {
				throw new Error("Browser auto-launch requires a loopback CDP endpoint");
			}
			const args = [
				"--remote-debugging-address=" + parsed.hostname,
				"--remote-debugging-port=" + (parsed.port || "9222"),
			];
			if (this.#launch.profileDirectory.trim())
				args.push(
					"--profile-directory=" + this.#launch.profileDirectory.trim(),
				);
			if (this.#launch.headless) args.push("--headless=new");
			const child = await this.#machine.start(
				{ argv: [command, ...args], onStdout: () => {} },
				startup,
			);
			let failure: Error | undefined;
			void child.exited.then(
				(code) => {
					failure = new Error("Chromium exited with code " + code);
				},
				(error) => {
					failure = new Error(String(error));
				},
			);
			try {
				for (;;) {
					await delay(150, undefined, { signal: startup });
					if (failure) throw failure;
					try {
						return await this.listTargets(startup);
					} catch {
						startup.throwIfAborted();
					}
				}
			} catch (error) {
				child.close();
				throw error;
			}
		}
	}

	async listTargets(signal?: AbortSignal): Promise<CdpTarget[]> {
		const res = await this.#machine.fetch(`${this.#baseUrl}/json/list`, {
			signal: this.#requestSignal(signal),
			redirect: "error",
		});
		if (!res.ok) throw new Error(`CDP /json/list failed: HTTP ${res.status}`);
		const all = (await res.json()) as CdpTarget[];
		return all.filter((t) => t.type === "page");
	}

	async newTab(url = "about:blank", signal?: AbortSignal): Promise<CdpTarget> {
		const res = await this.#machine.fetch(
			`${this.#baseUrl}/json/new?${encodeURIComponent(url)}`,
			{
				method: "PUT",
				redirect: "error",
				signal: this.#requestSignal(signal),
			},
		);
		if (!res.ok) throw new Error(`CDP /json/new failed: HTTP ${res.status}`);
		return (await res.json()) as CdpTarget;
	}

	async closeTab(tabId: string, signal?: AbortSignal): Promise<void> {
		const response = await this.#machine.fetch(
			`${this.#baseUrl}/json/close/${encodeURIComponent(tabId)}`,
			{
				signal: this.#requestSignal(signal),
				redirect: "error",
			},
		);
		if (!response.ok)
			throw new Error(`CDP /json/close failed: HTTP ${response.status}`);
	}

	async createBackgroundTab(
		url: string,
		signal?: AbortSignal,
	): Promise<string> {
		const response = await this.#machine.fetch(
			this.#baseUrl + "/json/version",
			{
				signal: this.#requestSignal(signal),
				redirect: "error",
			},
		);
		if (!response.ok)
			throw new Error("CDP browser discovery failed: HTTP " + response.status);
		const { webSocketDebuggerUrl } = (await response.json()) as {
			webSocketDebuggerUrl?: string;
		};
		await this.attach(
			{ type: "browser", id: "", url: "", title: "", webSocketDebuggerUrl },
			signal,
		);
		signal?.throwIfAborted();
		// Finish recording ownership once creation has been dispatched.
		const { targetId } = await this.send("Target.createTarget", {
			url,
			background: true,
		});
		if (typeof targetId !== "string")
			throw new Error("Missing tab id after open; check tabs before retrying");
		return targetId;
	}

	async attach(chosen: CdpTarget, signal?: AbortSignal): Promise<CdpTarget> {
		signal?.throwIfAborted();
		this.disconnect();
		const lifetime = this.#lifetime;
		const opening = this.#requestSignal(signal);
		opening.throwIfAborted();
		if (!chosen.webSocketDebuggerUrl)
			throw new Error("Missing CDP WebSocket endpoint");
		try {
			const ws = await this.#machine.connect(
				chosen.webSocketDebuggerUrl,
				opening,
				(raw) => {
					if (lifetime === this.#lifetime) this.#handleMessage(raw);
				},
				() => {
					if (lifetime === this.#lifetime) this.disconnect();
				},
			);
			if (opening.aborted) {
				ws.close();
				opening.throwIfAborted();
			}
			this.#ws = ws;
			this.#targetId = chosen.id;
			if (this.#onFrame && chosen.type === "page") {
				await this.send("Page.enable", {}, opening);
				await this.send("Runtime.enable", {}, opening);
				await this.send(
					"Emulation.setFocusEmulationEnabled",
					{ enabled: true },
					opening,
				);
				await this.startScreencast();
			}
			opening.throwIfAborted();
			return chosen;
		} catch (error) {
			if (lifetime === this.#lifetime) this.disconnect();
			throw error;
		}
	}

	async startScreencast(): Promise<void> {
		if (!this.connected) return;
		await this.send("Page.startScreencast", {
			format: "jpeg",
			quality: 88,
			maxWidth: 2560,
			maxHeight: 2560,
			everyNthFrame: 1,
		});
	}

	async refreshScreencast() {
		// Static pages need not repaint on a metrics change. Restart capture
		// so even an untouched blank tab supplies a correctly sized frame.
		await this.send("Page.stopScreencast");
		clearTimeout(this.#trailing);
		this.#lastFrameAt = 0;
		await this.startScreencast();
	}

	async send(
		method: string,
		params: Record<string, unknown> = {},
		signal?: AbortSignal,
	): Promise<Record<string, unknown>> {
		signal?.throwIfAborted();
		const ws = this.#ws;
		if (!ws) {
			throw new Error("Browser CDP is not connected");
		}
		const id = ++this.#seq;
		return await new Promise<Record<string, unknown>>((resolve, reject) => {
			const abort = () => {
				cleanup();
				reject(
					new Error("CDP command interrupted; outcome unknown: " + method),
				);
			};
			const timer = setTimeout(abort, this.#timeoutMs);
			const cleanup = () => {
				this.#pending.delete(id);
				clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
			};
			signal?.addEventListener("abort", abort, { once: true });
			this.#pending.set(id, {
				resolve: (v) => {
					const result = (v ?? {}) as Record<string, unknown>;
					if (
						this.#onFrame &&
						method === "Runtime.evaluate" &&
						result.exceptionDetails
					)
						reject(new Error("Browser evaluation threw an exception"));
					else if (method === "Page.navigate" && result.errorText)
						reject(new Error(String(result.errorText)));
					else resolve(result);
				},
				reject,
				cleanup,
			});
			try {
				ws.send(JSON.stringify({ id, method, params }));
				if (
					method === "Input.dispatchMouseEvent" &&
					typeof params.x === "number" &&
					typeof params.y === "number"
				)
					this.#onPointer?.(params.x, params.y);
			} catch (error) {
				cleanup();
				reject(error);
			}
		});
	}

	#handleMessage(raw: string): void {
		let msg: {
			id?: number;
			method?: string;
			params?: Record<string, unknown>;
			result?: unknown;
			error?: { message?: string };
		};
		try {
			msg = JSON.parse(raw) as typeof msg;
		} catch {
			return;
		}
		if (msg.id !== undefined) {
			const pending = this.#pending.get(msg.id);
			if (!pending) return;
			pending.cleanup();
			if (msg.error)
				pending.reject(new Error(msg.error.message ?? "CDP error"));
			else pending.resolve(msg.result);
			return;
		}
		if (msg.method)
			this.#events.dispatchEvent(
				new CustomEvent(msg.method, { detail: msg.params }),
			);
		if (msg.method === "Page.screencastFrame" && msg.params) {
			const sessionId = Number(msg.params.sessionId ?? 0);
			const data = typeof msg.params.data === "string" ? msg.params.data : "";
			const meta = (msg.params.metadata ?? {}) as {
				deviceWidth?: number;
				deviceHeight?: number;
				timestamp?: number;
			};
			if (this.connected && sessionId) {
				this.#ws?.send(
					JSON.stringify({
						id: ++this.#seq,
						method: "Page.screencastFrameAck",
						params: { sessionId },
					}),
				);
			}
			const now = Date.now();
			if (!data) return;
			// Chrome stops sending when a page settles. Keep its final frame even
			// when it arrived inside the configured FPS interval.
			clearTimeout(this.#trailing);
			const publish = () => {
				this.#lastFrameAt = Date.now();
				this.#onFrame?.({
					dataUrl: `data:image/jpeg;base64,${data}`,
					width: Math.round(meta.deviceWidth ?? 960),
					height: Math.round(meta.deviceHeight ?? 640),
					timestamp: now,
				});
			};
			const remaining = this.#minFrameIntervalMs - (now - this.#lastFrameAt);
			if (remaining <= 0) publish();
			else this.#trailing = setTimeout(publish, remaining);
		}
	}

	#clearPending(error: Error): void {
		for (const p of this.#pending.values()) {
			p.cleanup();
			p.reject(error);
		}
		this.#pending.clear();
	}

	disconnect(): void {
		const ws = this.#ws;
		this.#ws = undefined;
		this.#lifetime.abort();
		this.#lifetime = new AbortController();
		if (ws) this.#onClose?.();
		this.#targetId = undefined;
		this.#lastFrameAt = 0;
		clearTimeout(this.#trailing);
		this.#clearPending(new Error("CDP disconnected; command outcome unknown"));
		try {
			ws?.close();
		} catch {
			// Ignore close errors.
		}
	}
}
