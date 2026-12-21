import { createHash } from "node:crypto";
import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	deny,
	until,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	admitBySessionAccess,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	BrowserSession,
	BrowserAccess,
	BrowserFocus,
	type BrowserFrame,
	type BrowserActivity,
	type BrowserStatus,
	type BrowserTab,
} from "./contract.ts";
import { CdpClient } from "./cdp-client.ts";
import { BlankTabs, paneTabs, serveBlankTabs } from "./pane-tabs.ts";
import { joinViewport } from "./pane-viewport.ts";
import { assertHttpUrl } from "./shared/cdp/url.ts";
import { pressKey } from "./shared/cdp/actions/key.ts";
import { clickCoordinates } from "./shared/cdp/actions/click.ts";
import { ACTIVITY_HOLD_MS, type Routing } from "./routing.ts";

const CONTROL = allow({ granted: ["read", "control"] as const });
const READ = allow({ granted: ["read"] as const });
const DENIED = deny("Browser machine not available here");

export function servePane(host: FacetHost<PiRoamPrincipal>, routing: Routing) {
	serveBlankTabs(host);
	host.serve(
		BrowserFocus,
		({ session }, principal, _grant, self) => {
			const active = self.writable<MachineId | null>(routing.active);
			self.open(
				async () => routing.watch(() => active.set(routing.active)),
				(stop) => stop(),
			);
			if (principal.kind !== "person")
				return { machine: () => self.derive([active], () => null) };
			const access = self.get(BrowserAccess, {
				session,
				person: principal.person,
			}).access;
			return {
				machine: () =>
					self.derive([active, access], ([machine, allowed]) =>
						allowed.some((row) => row.machine === machine) ? machine : null,
					),
			};
		},
		{ admit: admitBySessionAccess(BrowserFocus) },
	);

	host.serve(
		BrowserSession,
		({ machine }, principal, _grant, self) => {
			if (principal.kind !== "person") throw new Error("Person required");
			const person = principal.person;
			const blanks = self.get(BlankTabs, {});
			const harness = self.registry(SessionHarness);
			const status = self.writable<BrowserStatus>("disconnected");
			const currentUrl = self.writable("");
			const title = self.writable("");
			const error = self.writable("");
			const tabs = self.writable<BrowserTab[]>([]);
			const frame = self.writable<BrowserFrame | null>(null);
			const agentTab = self.writable(routing.tab(machine));
			const activity = self.writable<BrowserActivity | null>(null);
			let requested: string | undefined;
			const manual = self.writable(false);
			const occupied = self.writable(routing.manual(machine));
			const key = Symbol();
			let owned = false;
			let client: CdpClient | undefined;
			let viewport: ReturnType<typeof joinViewport> | undefined;
			let disconnected = false;
			let failedTab: string | undefined;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let fade: ReturnType<typeof setTimeout> | undefined;

			// Keep presentation separate from the live action used by viewport
			// and input arbitration. A fast read can finish before the first frame.
			const showActivity = () => {
				const tab = routing.tab(machine);
				if (
					disconnected ||
					!tab ||
					requested !== tab ||
					routing.manual(machine)
				) {
					clearTimeout(fade);
					fade = undefined;
					activity.set(null);
					return;
				}
				const live = routing.activity(machine);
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

			const control = (take: boolean) => {
				if (owned === take) return;
				if (take && routing.manual(machine))
					throw new Error("Another person controls this browser");
				owned = take;
				// The short creation lease must not pin the UI to this machine.
				manual.set(take && status.value === "connected");
				routing.takeover(machine, key, take, take && !manual.value);
			};

			const detach = () => {
				clearTimeout(timer);
				clearTimeout(fade);
				fade = undefined;
				viewport?.leave();
				viewport = undefined;
				client?.setHandlers({});
				client?.disconnect();
				client = undefined;
				requested = undefined;
			};
			const drop = () => {
				detach();
				activity.set(null);
				status.set("disconnected");
				frame.set(null);
				tabs.set([]);
				currentUrl.set("");
				title.set("");
			};

			const refresh = async (cdp: CdpClient) => {
				const list = await cdp.listTargets();
				if (client !== cdp) return;
				const active = list.find((t) => t.id === cdp.targetId);
				const personal = paneTabs(routing.resolve(machine).machine, person);
				personal.prune(list);
				tabs.set(
					list
						.filter(
							(t) =>
								t === active ||
								t.id === routing.tab(machine) ||
								personal.ids.has(t.id),
						)
						.map(({ id, title, url }) => ({
							id,
							title,
							url,
							active: id === cdp.targetId,
						})),
				);
				currentUrl.set(active?.url ?? "");
				title.set(active?.title ?? "");
			};

			const failed = (problem: unknown) => {
				// Ignore repeat notifications for this target, not future agent
				// tabs. Only an explicit disconnect opts out of following.
				failedTab = routing.tab(machine);
				drop();
				control(false);
				status.set("error");
				error.set(problem instanceof Error ? problem.message : String(problem));
			};

			const poll = (cdp: CdpClient) => {
				if (client !== cdp) return;
				timer = setTimeout(() => {
					if (client !== cdp) return;
					void refresh(cdp).then(
						() => poll(cdp),
						(err) => {
							if (client === cdp) failed(err);
						},
					);
				}, 2000);
			};

			const connect = async (tabId?: string) => {
				if (tabId && client && requested === tabId) return;
				failedTab = undefined;
				drop();
				requested = tabId;
				showActivity();
				error.set("");
				status.set("connecting");
				let cdp: CdpClient | undefined;
				try {
					const route = routing.resolve(machine);
					cdp = new CdpClient(route.config.url, route.machine);
					client = cdp;
					// An agent may be opening its first target. Let focus replace
					// this attempt instead of interrupting the agent on pane mount.
					if (!tabId) {
						for (
							let pending = routing.pending(machine);
							pending;
							pending = routing.pending(machine)
						) {
							await pending;
							if (client !== cdp) return;
						}
						control(true);
					}
					cdp.setFps(route.config.fps);
					cdp.setTimeoutMs(route.config.timeoutMs);
					cdp.setLaunchOptions(route.config.launch);
					const list = tabId
						? await cdp.listTargets()
						: await cdp.ensureRunning();
					if (client !== cdp) return;
					// Scope ownership to the endpoint without persisting its URL.
					const blankKey = createHash("sha256")
						.update(JSON.stringify([machine, person, route.config.url]))
						.digest("hex");
					const previous = tabId
						? ""
						: await blanks.previous({ key: blankKey }, BACKGROUND_CONTEXT);
					if (client !== cdp) return;
					const target = tabId
						? list.find((t) => t.id === tabId)
						: await paneTabs(route.machine, person).blank(
								route.machine,
								route.config,
								list,
								previous,
							);
					if (client !== cdp) return;
					if (!target) {
						routing.closed(machine, tabId ?? "");
						throw new Error("Tab closed; reconnect to choose another tab");
					}
					if (!tabId && previous !== target.id) {
						await blanks.remember(
							{ key: blankKey, id: target.id },
							BACKGROUND_CONTEXT,
						);
						if (client !== cdp) return;
					}
					requested = target.id;
					viewport = joinViewport(
						route.machine,
						route.config,
						target,
						cdp,
						failed,
					);
					viewport.agent(!!routing.activity(machine));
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
						onClose: () => failed(new Error("Browser connection closed")),
					});
					await cdp.attach(target);
					if (client !== cdp) return;
					await refresh(cdp);
					if (client !== cdp) return;
					// Opening the pane reserves creation, not the person's first
					// interaction. Leave the agent free to start browsing.
					if (!tabId) control(false);
					status.set("connected");
					showActivity();
					poll(cdp);
				} catch (err) {
					if (client === cdp) failed(err);
				}
			};

			const follow = (tab: string) => {
				if (
					tab &&
					tab !== failedTab &&
					!occupied.value &&
					!manual.value &&
					!disconnected
				)
					void connect(tab);
			};
			self.open(
				async () => {
					const stop = routing.watch((id, tab, taken) => {
						if (id !== machine) return;
						const previous = agentTab.value;
						occupied.set(taken && !owned);
						agentTab.set(tab);
						viewport?.agent(!!routing.activity(machine));
						showActivity();
						if (!routing.connected(machine)) {
							drop();
							owned = false;
							manual.set(false);
							return;
						}
						if (taken && !owned) {
							// A parallel pane opening a blank is not human input.
							if (!routing.reserved(machine)) drop();
							return;
						}
						// A confirmed agent close can arrive on either side of the
						// socket close. Neither order is a connection failure.
						if (
							!owned &&
							previous &&
							!tab &&
							(requested === previous || failedTab === previous)
						) {
							drop();
							error.set("");
							failedTab = undefined;
							return;
						}
						follow(tab);
					});
					follow(routing.tab(machine));
					if (
						requested &&
						requested === routing.tab(machine) &&
						routing.recent(machine)
					)
						activity.set({ pointer: null });
					return stop;
				},
				(stop) => {
					stop();
					disconnected = true;
					detach();
					routing.takeover(machine, key, false);
				},
			);

			const edit = async (
				fn: (cdp: CdpClient) => Promise<unknown>,
				tabId?: string,
				point?: { width: number; height: number; x: number; y: number },
			) => {
				routing.resolve(machine);
				const cdp = client;
				if (!cdp?.connected || status.value !== "connected")
					throw new Error("Connect to the browser first");
				if (
					tabId !== undefined &&
					(tabId !== cdp.targetId || tabId !== frame.value?.tabId)
				)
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
					control(true);
					await fn(cdp);
				} finally {
					end?.();
				}
				return null;
			};
			const navigate = async (expression: string) =>
				edit(async (cdp) => {
					await cdp.send("Runtime.evaluate", { expression });
					await refresh(cdp);
				});

			return {
				status: () => self.derive([status], ([v]) => v),
				currentUrl: () => self.derive([currentUrl], ([v]) => v),
				title: () => self.derive([title], ([v]) => v),
				error: () => self.derive([error], ([v]) => v),
				tabs: () => self.derive([tabs], ([v]) => v),
				frame: () => self.derive([frame], ([v]) => v),
				agentTab: () => self.derive([agentTab], ([v]) => v),
				activity: () => self.derive([activity], ([v]) => v),
				manual: () => self.derive([manual], ([v]) => v),
				occupied: () => self.derive([occupied], ([v]) => v),
				connect: async (_, ctx) => {
					if (client || occupied.value) return null;
					disconnected = false;
					// The pane can be the first thing that starts this worker. Wait
					// for its machine and settings parts before resolving the route.
					const open = await until(
						harness,
						(value) => value !== undefined,
						ctx,
					);
					await open?.ready(ctx);
					if (disconnected || client || occupied.value) return null;
					await connect(routing.tab(machine) || undefined);
					return null;
				},
				disconnect: async () => {
					disconnected = true;
					drop();
					control(false);
					return null;
				},
				takeover: async ({ manual: take }) => {
					routing.resolve(machine);
					if (take && status.value !== "connected")
						throw new Error("Connect to the browser first");
					if (!take && status.value === "connecting") drop();
					control(take);
					return null;
				},
				navigate: ({ url }) =>
					edit(async (cdp) => {
						assertHttpUrl(url);
						await cdp.send("Page.navigate", { url });
						await refresh(cdp);
					}),
				back: () => navigate("history.back()"),
				forward: () => navigate("history.forward()"),
				reload: () => edit((cdp) => cdp.send("Page.reload")),
				selectTab: ({ tabId }) =>
					edit(() => {
						if (!tabs.value.some((t) => t.id === tabId))
							throw new Error("Tab no longer available");
						return connect(tabId);
					}),
				newTab: ({ url }) =>
					edit(async (cdp) => {
						if (url) assertHttpUrl(url);
						const target = await cdp.newTab(url);
						if (client === cdp && owned) {
							paneTabs(routing.resolve(machine).machine, person).ids.add(
								target.id,
							);
							await connect(target.id);
						}
					}),
				closeTab: ({ tabId }) =>
					edit(async (cdp) => {
						const next = tabs.value.find((t) => t.id !== tabId);
						if (!tabs.value.some((t) => t.id === tabId))
							throw new Error("Tab no longer available");
						const active = cdp.targetId === tabId;
						if (active) cdp.setHandlers({});
						try {
							await cdp.closeTab(tabId);
						} catch (err) {
							if (active && client === cdp) failed(err);
							throw err;
						}
						if (client !== cdp || !owned) return;
						routing.closed(machine, tabId);
						if (active && next) await connect(next.id);
						else if (active) {
							drop();
							control(false);
						} else if (client === cdp) await refresh(cdp);
					}),
				resize: async ({ tabId, ...size }) => {
					routing.resolve(machine);
					if (
						client?.targetId === tabId &&
						status.value === "connected" &&
						!occupied.value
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
