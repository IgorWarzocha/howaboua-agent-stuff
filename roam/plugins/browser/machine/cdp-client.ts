// Chrome DevTools Protocol client with optional browser launch and configurable timeouts.

import { pageInfo } from "../shared/cdp/pages.ts";
import { CdpTransport } from "../shared/cdp/transport.ts";
import { asRecord, asString } from "../shared/cdp/types.ts";
import type { BrowserMachine } from "./machine.ts";
import { setTimeout as delay } from "node:timers/promises";

export type CdpTarget = {
	readonly id: string;
	readonly title: string;
	readonly url: string;
	readonly type: string;
	readonly openerId?: string;
	readonly webSocketDebuggerUrl?: string;
};

export type CdpLaunchOptions = {
	readonly command: string;
	readonly profileDirectory: string;
	readonly headless: boolean;
};

export class CdpClient {
	#baseUrl: string;
	#transport: CdpTransport | undefined;
	readonly #machine: BrowserMachine;
	#lifetime = new AbortController();
	#targetId: string | undefined;
	#lastFrameAt = 0;
	#trailing: ReturnType<typeof setTimeout> | undefined;
	readonly #screencast: { fps: number } | undefined;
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

	constructor(
		baseUrl: string,
		machine: BrowserMachine,
		screencast?: { fps: number },
	) {
		this.#screencast = screencast;
		this.#machine = machine;
		this.#baseUrl = baseUrl.replace(/\/+$/, "");
	}

	get connection(): CdpTransport {
		if (!this.#transport) throw new Error("Browser CDP is not connected");
		return this.#transport;
	}

	get targetId(): string | undefined {
		return this.#targetId;
	}

	get connected(): boolean {
		return this.#transport !== undefined;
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
		const all: unknown = await res.json();
		if (!Array.isArray(all)) throw new Error("Invalid CDP target list");
		const targets: CdpTarget[] = [];
		for (const item of all) {
			const record = asRecord(item, "CDP target");
			if (record["type"] !== "page") continue;
			const { targetId, title, url, openerId } = pageInfo(record, "id");
			const socket = record["webSocketDebuggerUrl"];
			targets.push({
				id: targetId,
				...(openerId && { openerId }),
				title,
				url,
				type: "page",
				...(typeof socket === "string" ? { webSocketDebuggerUrl: socket } : {}),
			});
		}
		return targets;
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
		const webSocketDebuggerUrl = asString(
			asRecord(await response.json(), "CDP discovery")["webSocketDebuggerUrl"],
			"CDP browser endpoint",
		);
		await this.attach(
			{
				type: "browser",
				id: "",
				url: "",
				title: "",
				webSocketDebuggerUrl,
			},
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
					if (lifetime === this.#lifetime) this.#transport?.receive(raw);
				},
				() => {
					if (lifetime === this.#lifetime) this.disconnect();
				},
			);
			if (opening.aborted) {
				ws.close();
				opening.throwIfAborted();
			}
			const transport = new CdpTransport(ws, {
				timeoutMs: this.#timeoutMs,
				targetId: chosen.id,
				onDispatch: (method, params) => {
					if (
						method === "Input.dispatchMouseEvent" &&
						typeof params["x"] === "number" &&
						typeof params["y"] === "number"
					)
						this.#onPointer?.(params["x"], params["y"]);
				},
			});
			this.#transport = transport;
			transport.onEvent("Page.screencastFrame", (params) =>
				this.#frame(params),
			);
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
		const result = await this.connection.send(
			method,
			params,
			undefined,
			signal,
		);
		if (
			this.#onFrame &&
			method === "Runtime.evaluate" &&
			result["exceptionDetails"]
		)
			throw new Error("Browser evaluation threw an exception");
		if (method === "Page.navigate" && result["errorText"])
			throw new Error(String(result["errorText"]));
		return result;
	}

	#frame(params: Record<string, unknown>) {
		const sessionId = Number(params["sessionId"] ?? 0);
		const data = typeof params["data"] === "string" ? params["data"] : "";
		const meta = asRecord(params["metadata"] ?? {}, "screencast metadata");
		if (sessionId)
			this.#transport?.notify("Page.screencastFrameAck", { sessionId });
		const now = Date.now();
		if (!data) return;
		// Chrome stops sending when a page settles. Keep its final frame even
		// when it arrived inside the configured FPS interval.
		clearTimeout(this.#trailing);
		const publish = () => {
			this.#lastFrameAt = Date.now();
			this.#onFrame?.({
				dataUrl: `data:image/jpeg;base64,${data}`,
				width: Math.round(Number(meta["deviceWidth"] ?? 960)),
				height: Math.round(Number(meta["deviceHeight"] ?? 640)),
				timestamp: now,
			});
		};
		const interval = Math.round(1000 / (this.#screencast?.fps ?? 4));
		const remaining = interval - (now - this.#lastFrameAt);
		if (remaining <= 0) publish();
		else this.#trailing = setTimeout(publish, remaining);
	}

	disconnect(): void {
		const transport = this.#transport;
		this.#transport = undefined;
		this.#lifetime.abort();
		this.#lifetime = new AbortController();
		if (transport) this.#onClose?.();
		this.#targetId = undefined;
		this.#lastFrameAt = 0;
		clearTimeout(this.#trailing);
		try {
			transport?.close();
		} catch {
			// Ignore close errors.
		}
	}
}
