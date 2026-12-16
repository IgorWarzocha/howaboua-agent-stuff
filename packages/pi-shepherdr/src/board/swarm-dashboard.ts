import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { hyperlink } from "@earendil-works/pi-tui";
import type { BoardRuntime } from "@howaboua/pi-agent-comms/runtime";
import { activityStatus } from "../activity.js";
import { coreIdentity } from "../core/registration.js";
import type { AgentFleet } from "../fleet/index.js";
import type { AgentStatus } from "../types.js";
import { swarmPublisher } from "./swarm-publisher.js";

export interface SwarmWorker {
	agent: string;
	name: string;
	role: string;
	task: string;
	terminal: string;
	machine: string;
	sessionFile: string;
}

interface Post {
	id: string;
	author: string;
	text: string;
	at: number;
	notify: string[];
}

interface Run {
	thread: string;
	task: string;
	startedAt: number;
	lead: {
		agent: string;
		name: string;
		role: string;
		task: string;
		terminal: string;
		sessionFile: string;
		status: AgentStatus;
	};
	workers: SwarmWorker[];
	posts: Post[];
	question?: string;
	ended: boolean;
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
	let publisher: ReturnType<typeof swarmPublisher> | undefined;
	let unsubscribe: (() => void) | undefined;

	function render() {
		if (!run || !publisher) return;
		const { workers, lead, ...info } = run;
		const monitored = fleet.list();
		const members = workers.map(({ machine, ...worker }) => {
			const record = monitored.find(
				(item) =>
					item.machine === machine && item.terminalId === worker.terminal,
			);
			const status = record ? activityStatus(record.activity) : "unknown";
			return { ...worker, status, ...(machine === "local" ? {} : { machine }) };
		});
		publisher.update({ ...info, members: [lead, ...members] });
	}

	pi.on("agent_start", () => {
		if (!run || run.ended) return;
		delete run.question;
		run.lead.status = "working";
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
		run.lead.status = run.question ? "blocked" : "idle";
		render();
	});
	pi.on("session_shutdown", async () => {
		unsubscribe?.();
		unsubscribe = undefined;
		run = undefined;
		const previous = publisher;
		publisher = undefined;
		await previous?.close();
	});
	return {
		start(ctx: ExtensionContext, thread: string, input: string) {
			const identity = coreIdentity(ctx);
			const file = ctx.sessionManager.getSessionFile();
			if (!identity || !file || !swarm.subscribe) return;
			unsubscribe?.();
			publisher ??= swarmPublisher(identity, file, (error) =>
				ctx.ui.notify("Swarm pane unavailable: " + String(error), "warning"),
			);
			const agent = "/" + ctx.sessionManager.getSessionId();
			const task = preview(input);
			const startedAt = Date.now();
			run = {
				thread,
				task,
				startedAt,
				ended: false,
				workers: [],
				lead: {
					agent,
					name: "lead",
					role: "coordinator",
					task,
					terminal: identity.terminalId,
					sessionFile: file,
					status: "working",
				},
				posts: [
					{ id: thread, author: agent, text: task, at: startedAt, notify: [] },
				],
			};
			ctx.ui.setStatus(
				"agents-swarm",
				hyperlink("✳ Swarm", "herdr-swarm://open"),
			);
			const offFleet = fleet.subscribe(render);
			const offBoard = swarm.subscribe((event) => {
				if (!run || event.thread !== run.thread) return;
				if (event.post) {
					run.posts.push({ ...event.post, text: preview(event.post.text) });
					if (run.posts.length > 80) run.posts.shift();
				}
				if (event.ended) {
					run.ended = true;
					run.lead.status = "done";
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
			run.workers.push({ ...worker, task: preview(worker.task) });
			render();
		},
	};
}
