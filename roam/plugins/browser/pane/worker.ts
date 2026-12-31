import {
	ChordError,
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
	type AgentPresence,
	BrowserAccess,
	type BrowserFrame,
	type BrowserStatus,
	type BrowserTab,
} from "../contract.ts";
import type { CdpClient } from "../machine/cdp-client.ts";
import type { Viewer } from "./registry.ts";
import { joinViewport } from "./viewport-owner.ts";
import { assertHttpUrl } from "../shared/cdp/url.ts";
import { pressKey } from "../shared/cdp/actions/key.ts";
import { clickCoordinates } from "../shared/cdp/actions/click.ts";
import type { Routing } from "../machine/routing.ts";

const FPS = 8;
/** Someone who clicked and wandered off shouldn't keep the agent waiting. */
const HAND_BACK_MS = 120_000;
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
			const key: Viewer = { name: principal.name };
			const selected = self.writable("");
			const status = self.writable<BrowserStatus>("disconnected");
			const tabs = self.writable<BrowserTab[]>(pane.snapshot(key));
			const frame = self.writable<BrowserFrame | null>(null);
			const liveView = self.writable(true);
			const agents = self.writable<AgentPresence[]>([]);
			let client: CdpClient | undefined;
			let viewport: ReturnType<typeof joinViewport> | undefined;
			let disposed = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let leave: (() => void) | undefined;
			const handBacks = new Map<string, ReturnType<typeof setTimeout>>();

			const showAgents = () => {
				const next = selected.value ? pane.agents(selected.value) : [];
				if (next.length || agents.value.length) agents.set(next);
			};

			const drop = () => {
				clearTimeout(timer);
				leave?.();
				leave = undefined;
				viewport?.leave();
				viewport = undefined;
				client?.setHandlers({});
				client?.disconnect();
				client = undefined;
				// A closed pane has nothing left to show.
				if (disposed) return;
				selected.set("");
				agents.set([]);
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
				const profile = pane.profile(tabId) ?? "agent";
				const cdp = routing.client(machine, profile, {
					screencast: { fps: FPS },
				});
				client = cdp;
				selected.set(tabId);
				status.set("connecting");
				leave = pane.view(tabId);
				showAgents();
				try {
					const target = (await pane.refresh(cdp)).get(tabId);
					const live = await cdp.liveView();
					if (client !== cdp || !target || !pane.has(tabId)) return null;
					liveView.set(live);
					viewport = live
						? joinViewport(route.machine, cdp.browser, target, cdp, failed)
						: undefined;
					viewport?.agent(pane.acting(tabId));
					cdp.setHandlers({
						...(live && {
							onFrame: (next) => {
								if (!viewport?.accept(next)) return;
								frame.set({ ...next, tabId: target.id });
							},
						}),
						onClose: () => {
							if (client !== cdp) return;
							failed();
							void pane.refresh(cdp).catch(() => {});
						},
					});
					await cdp.attach(target);
					if (client !== cdp) return null;
					status.set("connected");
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
						viewport?.agent(pane.acting(tab));
						showAgents();
					};
					sync();
					return pane.watch(() => {
						try {
							sync();
						} catch (error) {
							// This pane is closing too. Let the other one finish its cleanup.
							if (!(error instanceof ChordError && error.code === "released"))
								throw error;
						}
					});
				},
				(stop) => {
					disposed = true;
					stop();
					for (const handBack of handBacks.values()) clearTimeout(handBack);
					handBacks.clear();
					drop();
					pane.release(key);
				},
			);
			/** Using a page takes control of it, for as long as someone is using it. */
			const touched = (tabId: string) => {
				const mine = pane
					.snapshot(key)
					.some((tab) => tab.id === tabId && tab.control === "manual");
				pane.takeover(tabId, key, true);
				// Someone who chose to take control decides when to give it back.
				const pending = handBacks.get(tabId);
				if (mine && !pending) return;
				clearTimeout(pending);
				const handBack = setTimeout(() => {
					handBacks.delete(tabId);
					if (pane.has(tabId)) pane.takeover(tabId, key, false);
				}, HAND_BACK_MS);
				handBack.unref();
				handBacks.set(tabId, handBack);
			};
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
					touched(tabId);
					await pane.untilDialog(tabId, () => fn(cdp));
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
				liveView: () => self.derive([liveView], ([v]) => v),
				agents: () => self.derive([agents], ([v]) => v),
				selectTab: ({ tabId }) => selectTab(tabId),
				takeover: async ({ tabId, manual }) => {
					routing.resolve(machine);
					clearTimeout(handBacks.get(tabId));
					handBacks.delete(tabId);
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
				newTab: async ({ profile }, ctx) => {
					const open = await until(
						harness,
						(value) => value !== undefined,
						ctx,
					);
					await open?.ready(ctx);
					const route = routing.resolve(machine);
					const cdp = routing.client(machine, profile);
					try {
						await cdp.ensureRunning();
						if (disposed) throw new Error("Pane closed");
						const { id, context } = await cdp.createBackgroundTab(
							"about:blank",
							undefined,
							profile === "private" ? { context: pane.context() } : undefined,
						);
						route.machine.check();
						pane.add(
							{ id, url: "about:blank", title: "" },
							{ profile, context },
							disposed ? undefined : key,
						);
						return id;
					} finally {
						cdp.disconnect();
					}
				},
				showTab: ({ tabId }) =>
					edit((cdp) => cdp.send("Page.bringToFront"), tabId),
				closeTab: async ({ tabId }) => {
					const route = routing.resolve(machine);
					const cdp = routing.client(machine, pane.profile(tabId) ?? "agent");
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
				answerDialog: async ({ tabId, accept, text }) => {
					routing.resolve(machine);
					await pane.answer(tabId, key, accept, text);
					return null;
				},
				clearInputRequest: async ({ tabId }) => {
					routing.resolve(machine);
					clearTimeout(handBacks.get(tabId));
					handBacks.delete(tabId);
					pane.clearInputRequest(tabId, key);
					return null;
				},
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
