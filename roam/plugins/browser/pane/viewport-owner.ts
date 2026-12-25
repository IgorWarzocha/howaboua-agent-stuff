import { CdpClient } from "../machine/cdp-client.ts";
import type { CdpTarget } from "../machine/control.ts";
import type { BrowserMachine } from "../machine/machine.ts";
import type { Browser } from "../machine/browsers.ts";

type Size = { width: number; height: number; deviceScaleFactor: number };
type View = { client: CdpClient; size?: Size; failed: (err: unknown) => void };

function bounded({ width, height, deviceScaleFactor }: Size): Size {
	// Keep the aspect ratio even on very large displays. Bound both the
	// raster workload and the frame carried by the session link.
	const scale = Math.min(
		1,
		2560 / Math.max(width, height),
		Math.sqrt(3_000_000 / width / height),
	);
	width = Math.max(1, Math.round(width * scale));
	height = Math.max(1, Math.round(height * scale));
	return {
		width,
		height,
		deviceScaleFactor: Math.min(
			2,
			Math.max(1, deviceScaleFactor),
			Math.sqrt(6_000_000 / width / height),
		),
	};
}

const machines = new WeakMap<BrowserMachine, Map<string, Viewport>>();

// Chromium has one layout per target. A separate, target-scoped CDP
// session keeps that layout stable when control passes between viewers.
export function joinViewport(
	machine: BrowserMachine,
	browser: Browser,
	target: CdpTarget,
	client: CdpClient,
	failed: View["failed"],
) {
	let tabs = machines.get(machine);
	if (!tabs) machines.set(machine, (tabs = new Map()));
	let viewport = tabs.get(target.id);
	if (!viewport) {
		const metrics = new CdpClient(browser, { role: "watcher" });
		viewport = new Viewport(metrics, target);
		tabs.set(target.id, viewport);
	}
	return viewport.join({ client, failed }, () => tabs.delete(target.id));
}

class Viewport {
	readonly #views = new Set<View>();
	readonly #metrics: CdpClient;
	readonly #target: CdpTarget;
	#applied: Size | undefined;
	#pending: Promise<void> | undefined;
	#inputs = 0;
	#repairing = false;
	#agentActive = false;

	constructor(metrics: CdpClient, target: CdpTarget) {
		this.#metrics = metrics;
		this.#target = target;
	}

	join(view: View, empty: () => void) {
		this.#views.add(view);
		return {
			agent: (active: boolean) => {
				this.#agentActive = active;
				if (!active) void this.#update();
			},
			accept: ({ width, height }: Pick<Size, "width" | "height">) => {
				const size = this.#applied;
				if (!size) return !this.#repairing;
				if (size.width === width && size.height === height) {
					this.#repairing = false;
					return true;
				}
				// Foregrounding a background target can reset Chromium's capture
				// surface to the desktop size while CSS metrics stay overridden.
				if (!this.#pending && !this.#repairing) {
					this.#repairing = true;
					this.#applied = undefined;
					void this.#update();
				}
				return false;
			},
			resize: (size: Size) => {
				view.size = bounded(size);
				return this.#update();
			},
			input: (width: number, height: number) => {
				if (
					this.#pending ||
					this.#repairing ||
					(this.#applied &&
						(width !== this.#applied.width || height !== this.#applied.height))
				)
					throw new Error("Browser viewport changed");
				this.#inputs++;
				return () => {
					this.#inputs--;
					void this.#update();
				};
			},
			leave: () => {
				this.#views.delete(view);
				if (!this.#views.size) {
					empty();
					void this.#restore();
				} else if (view.size) void this.#update();
			},
		};
	}

	/** Chrome restores the tab's own size with the connection. Ardia doesn't. */
	async #restore() {
		try {
			if (this.#metrics.connected)
				await this.#metrics.send("Emulation.clearDeviceMetricsOverride");
		} catch {
			// The tab is gone, and its size with it.
		} finally {
			this.#metrics.disconnect();
		}
	}

	// Only control-granted views submit sizes. Keep the first one stable
	// until it leaves, then reflow to the next. Never reflow mid-click.
	#desired() {
		for (const view of this.#views) if (view.size) return view.size;
		return undefined;
	}

	#update() {
		if (this.#pending) return this.#pending;
		if (
			this.#inputs ||
			!this.#views.size ||
			this.#same() ||
			(this.#agentActive && this.#desired())
		)
			return;
		this.#pending = this.#apply()
			.catch((err) => {
				for (const view of [...this.#views]) view.failed(err);
			})
			.finally(() => {
				this.#pending = undefined;
			});
		return this.#pending;
	}

	#same() {
		const size = this.#desired();
		if (!size) return !this.#metrics.connected;
		return (
			size.width === this.#applied?.width &&
			size.height === this.#applied.height &&
			size.deviceScaleFactor === this.#applied.deviceScaleFactor
		);
	}

	async #apply() {
		while (this.#views.size && !this.#same()) {
			const size = this.#desired();
			if (size) {
				if (this.#agentActive) return;
				if (!this.#metrics.connected) await this.#metrics.attach(this.#target);
				if (size !== this.#desired() || this.#agentActive) continue;
				await this.#metrics.send("Emulation.setDeviceMetricsOverride", {
					...size,
					mobile: false,
				});
			} else {
				this.#repairing = false;
				await this.#metrics.send("Emulation.clearDeviceMetricsOverride");
				this.#metrics.disconnect();
			}
			this.#applied = size;
			await Promise.all(
				[...this.#views].map(async (view) => {
					if (!view.client.connected) return;
					try {
						await view.client.refreshScreencast();
					} catch (err) {
						if (this.#views.has(view)) view.failed(err);
					}
				}),
			);
		}
	}
}
