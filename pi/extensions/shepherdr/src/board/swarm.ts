import { isDeepStrictEqual } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { BoardRuntime } from "@howaboua/pi-agent-comms/runtime";
import type { AgentFleet } from "../fleet/index.js";
import type { AgentBoardState } from "./host.js";
import { binding } from "./records.js";
import {
	registerSwarmDashboard,
	type ExternalSwarmBridge,
	type SwarmWorker,
} from "./swarm-dashboard.js";

export function registerSwarm(
	pi: ExtensionAPI,
	fleet: AgentFleet,
	board: BoardRuntime,
	getState: (ctx: Parameters<BoardRuntime["state"]>[0]) => AgentBoardState,
	externalBridge?: () => ExternalSwarmBridge | undefined,
) {
	const swarm = board.swarm;
	if (!swarm) return;
	const dashboard = registerSwarmDashboard(pi, fleet, swarm, externalBridge);
	let starting = false;
	pi.registerCommand("swarm", {
		description:
			"View the swarm board, start with /swarm <task> or stop with /swarm stop",
		handler: async (args, ctx) => {
			const task = args.trim();
			if (starting) return ctx.ui.notify("Swarm is starting.", "warning");
			if (!task) return dashboard.open(ctx);
			if (task === "stop") {
				if (!swarm.thread) return ctx.ui.notify("No active swarm.", "info");
				swarm.stop();
				dashboard.stop(ctx);
				return ctx.ui.notify(
					"Swarm wake-ups off. Running agents continue.",
					"info",
				);
			}
			if (swarm.thread)
				return ctx.ui.notify(
					`Swarm active: ${swarm.thread}. Use /swarm stop to end wake-ups.`,
					"info",
				);
			if (!ctx.isIdle())
				return ctx.ui.notify("Wait for the current turn to finish.", "warning");
			if (!fleet.isActive())
				return ctx.ui.notify(fleet.inactiveError().message, "error");
			const state = getState(ctx);
			if (state.status === "off")
				return ctx.ui.notify(
					"Swarm needs Board enabled. Use /board on or /board server.",
					"warning",
				);
			if (state.status === "unavailable")
				return ctx.ui.notify(
					state.reason ?? "Shared Board unavailable.",
					"warning",
				);
			const { identity } = state;
			if (!identity)
				return ctx.ui.notify(
					"Shared Board identity is unavailable.",
					"warning",
				);
			if (
				(identity.kind === "native" && binding(ctx).upstream) ||
				!ctx.sessionManager.getSessionFile()
			)
				return ctx.ui.notify(
					"Start a swarm in the saved Board owner session.",
					"warning",
				);

			starting = true;
			try {
				const session = ctx.sessionManager.getSessionId();
				const post = await board.execute(
					ctx,
					{ action: "post", channel: "swarm", text: task },
					crypto.randomUUID(),
				);
				const currentState = getState(ctx);
				if (
					ctx.sessionManager.getSessionId() !== session ||
					!ctx.isIdle() ||
					currentState.status !== "ready" ||
					!isDeepStrictEqual(currentState.identity, identity)
				)
					throw new Error("Session changed before swarm kickoff.");
				if (
					!post ||
					typeof post !== "object" ||
					!("thread_id" in post) ||
					typeof post.thread_id !== "string"
				)
					throw new Error("Board returned no swarm thread.");
				const thread = post.thread_id;
				swarm.start(thread);
				if (identity.kind === "hub") externalBridge?.()?.ensureSynced?.(ctx);
				dashboard.start(ctx, thread, task, identity.kind);
				pi.sendUserMessage(
					[
						`Coordinate this task with agents. Give each worker a distinct scope and spawn with board_thread_id="${thread}".`,
						"Share decisions and blockers in that thread. Explicit notify wakes idle participants; use it only when action is needed. Wait for automatic reports, integrate and verify the work, then mark the thread completed or abandoned.",
						task,
					].join("\n\n"),
				);
			} catch (error) {
				swarm.stop();
				ctx.ui.notify(String(error), "error");
			} finally {
				starting = false;
			}
		},
	});
	return {
		get thread() {
			return swarm.thread;
		},
		join(thread: string, worker: SwarmWorker) {
			swarm.join(thread, worker.agent);
			dashboard.join(thread, worker);
		},
		eligibility(thread: string, author: string, target: string) {
			return swarm.eligibility(thread, author, target);
		},
		canWakeHub(
			entry: { thread_id: string; author?: string; direct?: boolean },
			target: string,
		) {
			if (entry.direct !== true || !entry.author) return false;
			return swarm.eligibility(entry.thread_id, entry.author, target);
		},
	};
}
