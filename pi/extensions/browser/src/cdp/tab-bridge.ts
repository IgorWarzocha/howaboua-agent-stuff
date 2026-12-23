import type { ActiveTab } from "../shared/browser/execute-operation.js";
import type { CdpTransport } from "../shared/cdp/transport.js";
import { SerialQueue, waitForTurn } from "../shared/cdp/serial.js";
import { ElementRefs } from "../shared/cdp/refs.js";
import type { CdpConnection } from "../shared/cdp/types.js";
import { asRecord } from "../shared/cdp/types.js";

const TAB_IDLE_MS = 20 * 60 * 1_000;

function recordField(value: unknown, key: string): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return (value as Record<string, unknown>)[key];
}

export class TabBridge {
	readonly elementRefs = new ElementRefs();
	readonly targetId: string;
	readonly cdp: CdpTransport;
	readonly sessionId: string;
	private readonly tabCdp: CdpConnection;
	private readonly queue = new SerialQueue();
	/** Listeners on the shared connection, which outlives the tab. */
	private readonly listeners = new Set<() => void>();
	private idleTimer: ReturnType<typeof setTimeout> | undefined;
	private closed = false;
	private backgroundRendering: boolean | undefined = false;
	private readonly offDestroyed: () => void;
	private readonly offDetached: () => void;
	private readonly offClose: () => void;
	private readonly onClose: () => void;

	private constructor(
		targetId: string,
		cdp: CdpTransport,
		sessionId: string,
		onClose: () => void,
	) {
		this.targetId = targetId;
		this.cdp = cdp;
		this.sessionId = sessionId;
		this.onClose = onClose;
		this.tabCdp = {
			send: (method, params, commandSessionId, signal) =>
				cdp.send(method, params, commandSessionId, signal),
			// Cross-site frames report under sessions of their own. Listeners
			// check whose event it is.
			onEvent: (method, handler) => {
				const off = cdp.onEvent(method, handler);
				this.listeners.add(off);
				return () => {
					this.listeners.delete(off);
					off();
				};
			},
			waitForEvent: (method, timeout, signal, eventSessionId) =>
				cdp.waitForEvent(method, timeout, signal, eventSessionId ?? sessionId),
		};
		this.resetIdle();
		this.offDestroyed = cdp.onEvent("Target.targetDestroyed", (value) => {
			if (recordField(value, "targetId") === targetId) this.close(false);
		});
		this.offDetached = cdp.onEvent("Target.detachedFromTarget", (value) => {
			if (recordField(value, "sessionId") === sessionId) this.close(false);
		});
		this.offClose = cdp.onClose(() => this.close(false));
	}

	static async attach(
		cdp: CdpTransport,
		targetId: string,
		onClose: () => void,
		signal?: AbortSignal,
	): Promise<TabBridge> {
		signal?.throwIfAborted();
		const attach = cdp
			.send(
				"Target.attachToTarget",
				{ targetId, flatten: true },
				undefined,
				undefined,
			)
			.then((result) => {
				if (signal?.aborted) {
					const sessionId = recordField(result, "sessionId");
					if (typeof sessionId === "string") {
						void cdp
							.send("Target.detachFromTarget", { sessionId })
							.catch(() => undefined);
					}
				}
				return result;
			});
		void attach.catch(() => undefined);
		const response = asRecord(
			await waitForTurn(attach, signal),
			"Target.attachToTarget response",
		);
		if (typeof response["sessionId"] !== "string") {
			throw new Error("Chrome did not return a tab session");
		}
		return new TabBridge(targetId, cdp, response["sessionId"], onClose);
	}

	async run<T>(
		refId: string,
		signal: AbortSignal | undefined,
		action: (tab: ActiveTab) => Promise<T>,
	): Promise<T> {
		if (this.closed) throw new Error("Tab bridge is closed");
		return this.queue.run(async () => {
			if (this.closed) throw new Error("Tab bridge is closed");
			this.resetIdle();
			return await action({
				cdp: this.tabCdp,
				sessionId: this.sessionId,
				elementRefs: this.elementRefs,
				refId,
			});
		}, signal);
	}

	async setBackgroundRendering(
		enabled: boolean,
		signal?: AbortSignal,
	): Promise<void> {
		if (this.backgroundRendering === enabled) return;
		// An interrupted command may already have applied. Keep the state unknown
		// until Chrome acknowledges it, so the next action reestablishes it.
		this.backgroundRendering = undefined;
		await this.cdp.send(
			"Emulation.setFocusEmulationEnabled",
			{ enabled },
			this.sessionId,
			signal,
		);
		this.backgroundRendering = enabled;
	}

	close(detach = true): void {
		if (this.closed) return;
		this.closed = true;
		if (this.idleTimer) clearTimeout(this.idleTimer);
		this.offDestroyed();
		this.offDetached();
		this.offClose();
		for (const off of this.listeners) off();
		this.listeners.clear();
		this.elementRefs.clear();
		if (detach) {
			void this.cdp
				.send(
					"Target.detachFromTarget",
					{ sessionId: this.sessionId },
					undefined,
					undefined,
				)
				.catch(() => undefined);
		}
		this.onClose();
	}

	private resetIdle(): void {
		if (this.idleTimer) clearTimeout(this.idleTimer);
		this.idleTimer = setTimeout(() => this.close(), TAB_IDLE_MS);
		this.idleTimer.unref?.();
	}
}
