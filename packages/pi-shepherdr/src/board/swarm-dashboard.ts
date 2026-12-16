import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { hyperlink } from "@earendil-works/pi-tui";
import type { BoardRuntime } from "@howaboua/pi-agent-comms/runtime";
import { activityStatus } from "../activity.js";
import { nativeAgentName } from "../agent-identity.js";
import { readTerminal, resolvePiAgent, sessionPath } from "../core/agents.js";
import { coreIdentity } from "../core/registration.js";
import type { AgentFleet } from "../fleet/index.js";
import { swarmPublisher } from "./swarm-publisher.js";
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
}

interface Run extends SwarmData {
	thread: string;
	startedAt: number;
	firstSeq: number;
	members: [SwarmMember, ...SwarmMember[]];
}

function preview(text: string) {
	return text.length > 2048 ? text.slice(0, 2047) + "…" : text;
}

export function registerSwarmDashboard(
	pi: ExtensionAPI,
	fleet: AgentFleet,
	swarm: BoardRuntime["swarm"],
) {
	let run: Run | undefined;
	let overlay: ReturnType<typeof openSwarmBoard> | undefined;
	let publisher: ReturnType<typeof swarmPublisher> | undefined;
	let unsubscribe: (() => void) | undefined;

	function render() {
		if (!run) return;
		const monitored = fleet.list();
		for (const worker of run.members.slice(1)) {
			const record = monitored.find(
				(item) =>
					item.machine === (worker.machine ?? "local") &&
					item.terminalId === worker.terminal,
			);
			worker.status = record ? activityStatus(record.activity) : "unknown";
		}
		overlay?.refresh();
		publisher?.update({
			...run,
			task: preview(run.task),
			members: run.members.map((m) => ({ ...m, task: preview(m.task) })),
			posts: run.posts.map((p) => ({ ...p, text: preview(p.text) })),
		});
	}

	async function inspect(member: SwarmMember) {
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
		const panel = await liveWorker();
		const [recent, view] = await Promise.allSettled([
			readTerminal(client, panel.terminal_id, 40),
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
	pi.on("session_shutdown", async () => {
		unsubscribe?.();
		unsubscribe = undefined;
		overlay?.close();
		overlay = undefined;
		run = undefined;
		const previous = publisher;
		publisher = undefined;
		await previous?.close();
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
			overlay = openSwarmBoard(ctx, () => current, inspect);
		},
		start(ctx: ExtensionContext, thread: string, input: string) {
			const identity = coreIdentity(ctx);
			const file = ctx.sessionManager.getSessionFile();
			if (!file || !swarm.subscribe) return;
			unsubscribe?.();
			overlay?.close();
			overlay = undefined;
			if (identity)
				publisher ??= swarmPublisher(identity, file, (error) =>
					ctx.ui.notify("Swarm pane unavailable: " + String(error), "warning"),
				);
			const agent = "/" + ctx.sessionManager.getSessionId();
			const task = input;
			const startedAt = Date.now();
			run = {
				thread,
				task,
				startedAt,
				ended: false,
				firstSeq: 1,
				members: [
					{
						agent,
						name: "lead",
						role: "coordinator",
						task,
						terminal: identity?.terminalId ?? "",
						sessionFile: file,
						status: "working",
					},
				],
				posts: [
					{ id: thread, author: agent, text: task, at: startedAt, notify: [] },
				],
			};
			ctx.ui.setStatus(
				"agents-swarm",
				identity ? hyperlink("✳ Swarm", "herdr-swarm://open") : "✳ Swarm",
			);
			const offFleet = fleet.subscribe(render);
			const offBoard = swarm.subscribe((event) => {
				if (!run || event.thread !== run.thread) return;
				if (event.post) {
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
	};
}
