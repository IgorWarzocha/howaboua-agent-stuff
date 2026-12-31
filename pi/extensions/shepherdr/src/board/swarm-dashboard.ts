import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { BoardRuntime } from "@howaboua/pi-agent-comms/runtime";
import { activityStatus } from "../activity.js";
import { nativeAgentName } from "../agent-identity.js";
import { requirePiPeer } from "../backend.js";
import { resolvePiAgent, sessionPath } from "../core/agents.js";
import { coreIdentity } from "../core/registration.js";
import type { AgentFleet } from "../fleet/index.js";
import { attributeAgentPrompt } from "../messages/attribution.js";
import type { AgentStatus } from "../types.js";
import { workerPeek } from "./swarm-peek.js";
import {
	openSwarmBoard,
	type SwarmData,
	type SwarmMember,
} from "./swarm-tui.js";

export interface SwarmWorker {
	agent: string;
	name: string;
	role: string;
	task: string;
	terminal: string;
	machine: string;
	sessionFile: string;
	harness?: "pi" | "agy" | "claude";
	workerId?: string;
}

export interface ExternalSwarmBridge {
	status(member: SwarmMember): AgentStatus;
	sessionRef?(workerId: string): string | undefined;
	readLatest(member: SwarmMember): Promise<string | undefined>;
	sendMessage(member: SwarmMember, text: string): Promise<void>;
	verifyLive(member: SwarmMember): Promise<void>;
	onChange?(listener: () => void): () => void;
	onBoardInvalidation?(listener: () => void): () => void;
	ensureSynced?(ctx: ExtensionContext): void;
	readBoardThread?(
		ctx: ExtensionContext,
		threadId: string,
		cursor?: string,
	): Promise<Record<string, unknown> | undefined>;
}

function isExternalMember(member: SwarmMember): boolean {
	return member.harness !== undefined && member.harness !== "pi";
}

interface Run extends SwarmData {
	thread: string;
	firstSeq: number;
	members: [SwarmMember, ...SwarmMember[]];
}

export function registerSwarmDashboard(
	pi: ExtensionAPI,
	fleet: AgentFleet,
	swarm: BoardRuntime["swarm"],
	externalBridge?: () => ExternalSwarmBridge | undefined,
) {
	let run: Run | undefined;
	let overlay: ReturnType<typeof openSwarmBoard> | undefined;
	let unsubscribe: (() => void) | undefined;

	function render() {
		if (!run) return;
		const monitored = fleet.list();
		const bridge = externalBridge?.();
		for (const worker of run.members.slice(1)) {
			if (isExternalMember(worker)) {
				const ref = worker.workerId
					? bridge?.sessionRef?.(worker.workerId)
					: undefined;
				if (ref) worker.agent = ref;
				worker.status = bridge ? bridge.status(worker) : "unknown";
				continue;
			}
			const record = monitored.find(
				(item) =>
					item.machine === (worker.machine ?? "local") &&
					item.terminalId === worker.terminal,
			);
			worker.status = record ? activityStatus(record.activity) : "unknown";
		}
		overlay?.refresh();
	}

	function workerConnection(member: SwarmMember) {
		const { client, monitor } = fleet.connected(member.machine);
		async function liveWorker() {
			const panel = await resolvePiAgent(client, member.terminal);
			if (
				panel.terminal_id !== member.terminal ||
				sessionPath(panel) !== member.sessionFile ||
				(await nativeAgentName(client, panel)) !== member.agent
			)
				throw new Error(
					"The original Pi session is no longer at this terminal.",
				);
			return panel;
		}
		return { client, monitor, liveWorker };
	}

	async function inspect(member: SwarmMember) {
		if (isExternalMember(member)) {
			const bridge = externalBridge?.();
			if (bridge) await bridge.verifyLive(member);
			const { client } = fleet.connected(member.machine);
			const [recent, latest] = await Promise.allSettled([
				client.readTerminal(member.terminal, 40),
				bridge ? bridge.readLatest(member) : Promise.resolve(undefined),
			]);
			if (bridge) await bridge.verifyLive(member);
			const activity =
				recent.status === "fulfilled"
					? recent.value.text.trimEnd().slice(-36_000)
					: "Terminal activity unavailable: " + String(recent.reason);
			const reply = latest.status === "fulfilled" ? latest.value : undefined;
			if (reply && !activity.includes(reply))
				return [activity, "Latest reply\n" + reply]
					.filter(Boolean)
					.join("\n\n");
			return activity || "No activity yet.";
		}
		const { client, monitor, liveWorker } = workerConnection(member);
		const panel = await liveWorker();
		const [recent, view] = await Promise.allSettled([
			client.readTerminal(panel.terminal_id, 40),
			monitor.view(panel),
		]);
		// Core reads by terminal, not session. Discard the snapshot on a switch.
		await liveWorker();
		const activity =
			recent.status === "fulfilled"
				? recent.value.text.trimEnd().slice(-36_000)
				: "Terminal activity unavailable: " + String(recent.reason);
		const reply =
			view.status === "fulfilled" ? view.value.assistant?.text : undefined;
		if (reply && !activity.includes(reply))
			return [activity, "Latest reply\n" + reply].filter(Boolean).join("\n\n");
		return activity || "No activity yet.";
	}

	pi.on("agent_start", () => {
		if (!run || run.ended) return;
		delete run.question;
		run.members[0].status = "working";
		render();
	});
	pi.on("agent_end", ({ messages }) => {
		if (!run || run.ended) return;
		const reply = messages.findLast((m) => m.role === "assistant");
		const text =
			reply?.role === "assistant" && reply.stopReason === "stop"
				? reply.content
						.filter((c) => c.type === "text")
						.map((c) => c.text)
						.join("\n")
						.trim()
				: "";
		if (text.endsWith("?"))
			run.question = text.split("\n").at(-1)?.slice(-500) ?? text;
	});
	pi.on("agent_settled", ({ aborted }) => {
		if (!run || run.ended) return;
		if (aborted) delete run.question;
		run.members[0].status = run.question ? "blocked" : "idle";
		render();
	});
	pi.on("session_shutdown", () => {
		unsubscribe?.();
		unsubscribe = undefined;
		overlay?.close();
		overlay = undefined;
		run = undefined;
	});
	return {
		open(ctx: ExtensionContext) {
			const current = run;
			if (!current)
				return ctx.ui.notify("Start a swarm with /swarm <task>.", "info");
			if (ctx.mode !== "tui")
				return ctx.ui.notify(
					"The swarm board needs interactive Pi.",
					"warning",
				);
			overlay?.close();
			const session = ctx.sessionManager.getSessionId();
			overlay = openSwarmBoard(
				ctx,
				() => current,
				inspect,
				async (member, text) => {
					if (isExternalMember(member)) {
						const bridge = externalBridge?.();
						if (!bridge)
							throw new Error("External worker Hub bridge is unavailable.");
						if (
							current !== run ||
							ctx.sessionManager.getSessionId() !== session
						)
							throw new Error("The coordinator session changed.");
						await bridge.sendMessage(member, text);
						return;
					}
					const { client, monitor, liveWorker } = workerConnection(member);
					const message = await attributeAgentPrompt(
						fleet.connected().client,
						session,
						text,
						"message",
					);
					const panel = await liveWorker();
					if (current !== run || ctx.sessionManager.getSessionId() !== session)
						throw new Error("The coordinator session changed.");
					await requirePiPeer(client).sendMessage(panel, message);
					monitor.noteMessage(panel.pane_id, text);
				},
				workerPeek(ctx, fleet, current.members[0].terminal, async (member) => {
					if (isExternalMember(member)) {
						const bridge = externalBridge?.();
						if (bridge) await bridge.verifyLive(member);
					} else {
						await workerConnection(member).liveWorker();
					}
					if (current !== run || ctx.sessionManager.getSessionId() !== session)
						throw new Error("The coordinator session changed.");
				}),
			);
		},
		start(
			ctx: ExtensionContext,
			thread: string,
			input: string,
			boardKind: "native" | "hub" = "native",
		) {
			const identity = coreIdentity(ctx);
			const file = ctx.sessionManager.getSessionFile();
			if (!file || !swarm.subscribe) return;
			unsubscribe?.();
			overlay?.close();
			overlay = undefined;
			const agent = "/" + ctx.sessionManager.getSessionId();
			run = {
				thread,
				task: input,
				ended: false,
				firstSeq: 1,
				members: [
					{
						agent,
						name: "lead",
						role: "coordinator",
						task: input,
						terminal: identity?.terminalId ?? "",
						sessionFile: file,
						status: "working",
					},
				],
				posts: [
					{
						id: thread,
						author: agent,
						text: input,
						at: Date.now(),
						notify: [],
					},
				],
			};
			ctx.ui.setStatus("agents-swarm", "Swarm");
			const offFleet = fleet.subscribe(render);
			const bridge = externalBridge?.();
			const offExternal = bridge?.onChange?.(render);
			const seenPostIds = new Set<string>([thread]);
			let refreshingServer = false;
			let refreshServerDirty = false;
			const refreshServerThread = async () => {
				if (!run || run.ended || run.thread !== thread) return;
				if (refreshingServer) {
					refreshServerDirty = true;
					return;
				}
				refreshingServer = true;
				try {
					do {
						refreshServerDirty = false;
						let cursor: string | undefined;
						let threadStatus: unknown;
						for (let page = 0; page < 20; page += 1) {
							const raw = await bridge?.readBoardThread?.(ctx, thread, cursor);
							if (!run || run.ended || run.thread !== thread) return;
							if (!raw || typeof raw !== "object") break;
							const detail = raw as Record<string, unknown>;
							threadStatus = detail["status"];
							const results = Array.isArray(detail["results"])
								? detail["results"]
								: [];
							for (const item of results) {
								if (!item || typeof item !== "object") continue;
								const post = item as Record<string, unknown>;
								const id =
									typeof post["message_id"] === "string"
										? post["message_id"]
										: undefined;
								if (!id || seenPostIds.has(id)) continue;
								seenPostIds.add(id);
								const createdAt = post["created_at"];
								run.posts.push({
									id,
									author:
										typeof post["author"] === "string" ? post["author"] : "",
									text: typeof post["text"] === "string" ? post["text"] : "",
									at:
										typeof createdAt === "string" &&
										!Number.isNaN(Date.parse(createdAt))
											? Date.parse(createdAt)
											: Date.now(),
									notify: [],
								});
								if (run.posts.length > 80) {
									run.posts.shift();
									run.firstSeq++;
								}
							}
							const nextCursor = detail["next_cursor"];
							if (
								detail["has_more"] === true &&
								typeof nextCursor === "string" &&
								nextCursor
							) {
								cursor = nextCursor;
							} else {
								break;
							}
						}
						if (threadStatus === "completed" || threadStatus === "abandoned") {
							swarm.stop();
							if (run) {
								run.ended = true;
								run.members[0].status = "done";
								delete run.question;
								unsubscribe?.();
								unsubscribe = undefined;
								ctx.ui.setStatus("agents-swarm", undefined);
							}
						}
						render();
					} while (
						refreshServerDirty &&
						run &&
						!run.ended &&
						run.thread === thread
					);
				} catch {
					// Ignore transient server board read failures; next invalidation retries.
				} finally {
					refreshingServer = false;
				}
			};
			const offServerBoard =
				boardKind === "hub"
					? bridge?.onBoardInvalidation?.(() => {
							void refreshServerThread();
						})
					: undefined;
			const offBoard = swarm.subscribe((event) => {
				if (!run || event.thread !== run.thread) return;
				if (event.post && !seenPostIds.has(event.post.id)) {
					seenPostIds.add(event.post.id);
					run.posts.push(event.post);
					if (run.posts.length > 80) {
						run.posts.shift();
						run.firstSeq++;
					}
				}
				if (event.ended) {
					run.ended = true;
					run.members[0].status = "done";
					delete run.question;
					unsubscribe?.();
					unsubscribe = undefined;
					ctx.ui.setStatus("agents-swarm", undefined);
				}
				render();
			});
			unsubscribe = () => {
				offFleet();
				offExternal?.();
				offServerBoard?.();
				offBoard();
			};
			render();
		},
		join(thread: string, worker: SwarmWorker) {
			if (!run || run.ended || thread !== run.thread) return;
			const { machine, ...details } = worker;
			run.members.push({
				...details,
				status: "unknown",
				...(machine === "local" ? {} : { machine }),
			});
			render();
		},
		stop(ctx: ExtensionContext) {
			if (!run) return;
			run.ended = true;
			run.members[0].status = "done";
			delete run.question;
			unsubscribe?.();
			unsubscribe = undefined;
			ctx.ui.setStatus("agents-swarm", undefined);
			render();
		},
	};
}
