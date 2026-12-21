import type { CdpClient } from "./client.js";
import { waitForTurn } from "./serial.js";
import type { CdpConnection, ElementRefs } from "../shared/cdp/types.js";
import { asRecord } from "../shared/cdp/types.js";

const TAB_IDLE_MS = 20 * 60 * 1_000;

export interface ActiveTab {
	cdp: CdpConnection;
	sessionId: string;
	elementRefs: ElementRefs;
	refId: string;
}

function recordField(value: unknown, key: string): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return (value as Record<string, unknown>)[key];
}

export class TabBridge {
	readonly elementRefs: ElementRefs = new Map();
	readonly targetId: string;
	readonly cdp: CdpClient;
	readonly sessionId: string;
	private readonly tabCdp: CdpConnection;
	private tail = Promise.resolve();
	private idleTimer: ReturnType<typeof setTimeout> | undefined;
	private closed = false;
	private backgroundRendering: boolean | undefined = false;
	private readonly offDestroyed: () => void;
	private readonly offDetached: () => void;
	private readonly offClose: () => void;
	private readonly onClose: () => void;

	private constructor(
		targetId: string,
		cdp: CdpClient,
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
			onEvent: (method, handler) =>
				cdp.onEvent(method, (params, eventSessionId) => {
					if (eventSessionId === sessionId) handler(params, eventSessionId);
				}),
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
		cdp: CdpClient,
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
		let release!: () => void;
		const turn = new Promise<void>((resolveValue) => {
			release = resolveValue;
		});
		const previous = this.tail;
		this.tail = previous.then(
			() => turn,
			() => turn,
		);
		try {
			await waitForTurn(previous, signal);
			if (this.closed) throw new Error("Tab bridge is closed");
			this.resetIdle();
			return await action({
				cdp: this.tabCdp,
				sessionId: this.sessionId,
				elementRefs: this.elementRefs,
				refId,
			});
		} finally {
			release();
		}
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
