import {
	allow,
	constant,
	deny,
	until,
	type contribute,
} from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	BrowserSession,
	BrowserAccess,
	type BrowserFrame,
	type BrowserActivity,
	type BrowserStatus,
	type BrowserTab,
} from "../contract.ts";
import { CdpClient } from "../machine/cdp-client.ts";
import { joinViewport } from "./viewport-owner.ts";
import { assertHttpUrl } from "../shared/cdp/url.ts";
import { pressKey } from "../shared/cdp/actions/key.ts";
import { clickCoordinates } from "../shared/cdp/actions/click.ts";
import type { Routing } from "../machine/routing.ts";
import { ACTIVITY_HOLD_MS } from "./registry.ts";

const CONTROL = allow({ granted: ["read", "control"] as const });
const READ = allow({ granted: ["read"] as const });
const DENIED = deny("Browser machine not available here");

export function servePane(
	host: Parameters<typeof contribute>[0],
	routing: Routing,
) {
	host.serve(
		BrowserSession,
		({ machine }, principal, _grant, self) => {
			if (principal.kind !== "person") throw new Error("Person required");
			const harness = self.registry(SessionHarness);
			const pane = routing.pane(machine);
			const key = Symbol();
			const selected = self.writable("");
			const status = self.writable<BrowserStatus>("disconnected");
			const tabs = self.writable<BrowserTab[]>(pane.snapshot(key));
			const frame = self.writable<BrowserFrame | null>(null);
			const activity = self.writable<BrowserActivity | null>(null);
			let client: CdpClient | undefined;
			let viewport: ReturnType<typeof joinViewport> | undefined;
			let disposed = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let fade: ReturnType<typeof setTimeout> | undefined;

			// Keep presentation separate from the live action used by viewport
			// and input arbitration. A fast read can finish before the first frame.
			const showActivity = () => {
				const tab = selected.value;
				if (!tab || !client) {
					clearTimeout(fade);
					fade = undefined;
					activity.set(null);
					return;
				}
				const live = pane.activity(tab);
				if (live) {
					clearTimeout(fade);
					fade = undefined;
					activity.set(live);
				} else if (
					!fade &&
					activity.value &&
					status.value === "connected" &&
					frame.value
				) {
					fade = setTimeout(() => {
						fade = undefined;
						activity.set(null);
					}, ACTIVITY_HOLD_MS);
				}
			};

			const drop = () => {
				clearTimeout(timer);
				clearTimeout(fade);
				fade = undefined;
				viewport?.leave();
				viewport = undefined;
				client?.setHandlers({});
				client?.disconnect();
				client = undefined;
				selected.set("");
				activity.set(null);
				frame.set(null);
				status.set("disconnected");
			};
			const failed = () => {
				const tab = selected.value;
				drop();
				selected.set(tab);
				status.set("error");
			};
			const poll = (cdp: CdpClient) => {
				if (client !== cdp) return;
				timer = setTimeout(() => {
					if (client !== cdp) return;
					void pane.refresh(cdp).then(
						() => poll(cdp),
						() => {
							if (client === cdp) failed();
						},
					);
				}, 2000);
			};

			const selectTab = async (tabId: string) => {
				if (disposed || (tabId && !pane.has(tabId)))
					throw new Error("Tab no longer available");
				if (client && selected.value === tabId) return null;
				drop();
				if (!tabId) return null;
				const route = routing.resolve(machine);
				const cdp = new CdpClient(
					route.config.url,
					route.machine,
					route.config,
				);
				client = cdp;
				selected.set(tabId);
				status.set("connecting");
				showActivity();
				if (!activity.value && pane.recent(tabId))
					activity.set({ pointer: null });
				try {
					cdp.setTimeoutMs(route.config.timeoutMs);
					const target = (await pane.refresh(cdp)).get(tabId);
					if (client !== cdp || !target || !pane.has(tabId)) return null;
					viewport = joinViewport(
						route.machine,
						route.config,
						target,
						cdp,
						failed,
					);
					viewport.agent(!!pane.activity(tabId));
					cdp.setHandlers({
						onFrame: (next) => {
							if (!viewport?.accept(next)) return;
							const prior = frame.value;
							frame.set({ ...next, tabId: target.id });
							if (!prior) showActivity();
							else if (
								activity.value?.pointer &&
								(prior.width !== next.width || prior.height !== next.height)
							)
								activity.set({ pointer: null });
						},
						onClose: () => {
							if (client !== cdp) return;
							failed();
							void pane.refresh(cdp).catch(() => {});
						},
					});
					await cdp.attach(target);
					if (client !== cdp) return null;
					status.set("connected");
					showActivity();
					poll(cdp);
				} catch {
					if (client === cdp) failed();
				}
				return null;
			};
			self.open(
				async () => {
					const sync = () => {
						tabs.set(pane.snapshot(key));
						const tab = selected.value;
						if (!tab) return;
						if (!pane.has(tab)) {
							drop();
							return;
						}
						viewport?.agent(!!pane.activity(tab));
						showActivity();
					};
					sync();
					return pane.watch(sync);
				},
				(stop) => {
					disposed = true;
					stop();
					drop();
					pane.release(key);
				},
			);
			const edit = async (
				fn: (cdp: CdpClient) => Promise<unknown>,
				tabId: string,
				point?: { width: number; height: number; x: number; y: number },
			) => {
				routing.resolve(machine);
				const cdp = client;
				if (!cdp?.connected || status.value !== "connected")
					throw new Error("Connect to the browser first");
				if (tabId !== cdp.targetId || (point && tabId !== frame.value?.tabId))
					throw new Error("Browser target changed");
				if (
					point &&
					(point.width !== frame.value?.width ||
						point.height !== frame.value.height ||
						point.x < 0 ||
						point.x >= point.width ||
						point.y < 0 ||
						point.y >= point.height)
				)
					throw new Error("Browser viewport changed");
				const end = point && viewport?.input(point.width, point.height);
				try {
					pane.takeover(tabId, key, true);
					await fn(cdp);
				} finally {
					end?.();
				}
				return null;
			};
			const navigate = (tabId: string, expression: string) =>
				edit(async (cdp) => {
					await cdp.send("Runtime.evaluate", { expression });
					await pane.refresh(cdp);
				}, tabId);
			return {
				status: () => self.derive([status], ([v]) => v),
				selected: () => self.derive([selected], ([v]) => v),
				tabs: () => self.derive([tabs], ([v]) => v),
				frame: () => self.derive([frame], ([v]) => v),
				activity: () => self.derive([activity], ([v]) => v),
				selectTab: ({ tabId }) => selectTab(tabId),
				takeover: async ({ tabId, manual }) => {
					routing.resolve(machine);
					pane.takeover(tabId, key, manual);
					return null;
				},
				navigate: ({ tabId, url }) =>
					edit(async (cdp) => {
						assertHttpUrl(url);
						await cdp.send("Page.navigate", { url });
						await pane.refresh(cdp);
					}, tabId),
				back: ({ tabId }) => navigate(tabId, "history.back()"),
				forward: ({ tabId }) => navigate(tabId, "history.forward()"),
				reload: ({ tabId }) => edit((cdp) => cdp.send("Page.reload"), tabId),
				newTab: async (_, ctx) => {
					const open = await until(
						harness,
						(value) => value !== undefined,
						ctx,
					);
					await open?.ready(ctx);
					const route = routing.resolve(machine);
					const cdp = new CdpClient(route.config.url, route.machine);
					cdp.setTimeoutMs(route.config.timeoutMs);
					cdp.setLaunchOptions(route.config.launch);
					try {
						await cdp.ensureRunning();
						if (disposed) throw new Error("Pane closed");
						const id = await cdp.createBackgroundTab("about:blank");
						route.machine.check();
						pane.add(
							{ id, url: "about:blank", title: "" },
							disposed ? undefined : key,
						);
						return id;
					} finally {
						cdp.disconnect();
					}
				},
				closeTab: async ({ tabId }) => {
					const route = routing.resolve(machine);
					const cdp = new CdpClient(route.config.url, route.machine);
					cdp.setTimeoutMs(route.config.timeoutMs);
					try {
						pane.takeover(tabId, key, true);
						await cdp.closeTab(tabId);
						route.machine.check();
						pane.closed(tabId);
						return null;
					} finally {
						cdp.disconnect();
					}
				},
				resize: async ({ tabId, ...size }) => {
					routing.resolve(machine);
					if (
						client?.targetId === tabId &&
						status.value === "connected" &&
						tabs.value.some((t) => t.id === tabId && t.control !== "occupied")
					)
						await viewport?.resize(size);
					return null;
				},
				click: (args) =>
					edit(
						(cdp) =>
							clickCoordinates(
								cdp.connection,
								args.tabId,
								args.x,
								args.y,
								undefined,
								args.button,
							),
						args.tabId,
						args,
					),
				scroll: ({ tabId, width, height, ...args }) =>
					edit(
						(cdp) =>
							cdp.send("Input.dispatchMouseEvent", {
								type: "mouseWheel",
								...args,
							}),
						tabId,
						{ width, height, ...args },
					),
				type: ({ tabId, text }) =>
					edit((cdp) => cdp.send("Input.insertText", { text }), tabId),
				pressKey: ({ tabId, key }) =>
					edit((cdp) => pressKey(cdp.connection, tabId, key), tabId),
			};
		},
		{
			admit: ({ session, machine }, principal, self) => {
				if (
					principal.kind !== "person" ||
					session !== self.registry(WorkerRuntime).value.session
				)
					return constant(deny("Not this session"));
				const access = self.get(BrowserAccess, {
					session,
					person: principal.person,
				}).access;
				return self.derive([access], ([rows]) => {
					const grant = rows.find((row) => row.machine === machine)?.grant;
					if (!grant || grant === "none") return DENIED;
					return grant === "use" ? CONTROL : READ;
				});
			},
		},
	);
}
