// Connects the session's mcp.json servers to the harness, the machine they run on and Pi's server.
import {
	contribute,
	reportError,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { MachineProcesses } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	HeldThings,
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { McpPrograms, McpSessionFiles } from "../session-files.ts";
import type { FileServers } from "./file-servers.ts";
import { RunningPrograms } from "./run-programs.ts";

export function serveFileServers(
	host: RoamFacetHost,
	files: FileServers,
): void {
	contribute(host, mcpPlugin.id("session-files"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const told = part.get(McpSessionFiles, { session });
		const programs = part.get(McpPrograms, { session });
		const starter = part.registry(MachineProcesses);
		const harnesses = part.registry(SessionHarness);
		const holding = part.registry(HeldThings);
		part.onLive(async (ctx) => {
			const running = new RunningPrograms({
				programs,
				starter: () => starter.value,
				harness: () => files.harness,
				inHarness: (context) => files.inHarness(context),
				programOf: (link) => files.programOf(link),
			});
			let stop: (() => Promise<unknown>) | undefined;
			/** A reload brings another harness. */
			const follow = async (harness: OpenHarness | undefined) => {
				await stop?.();
				stop = undefined;
				files.open(harness);
				if (!harness) return;
				const locations = await harness.locations.watch(ctx);
				stop = () => locations.stop();
				files.at(locations.value);
				locations.start(async (call) => {
					if (call.kind === "value") files.at(call.value);
				});
			};
			files.attach(session, told, ctx);
			const opened = await harnesses.watch(ctx);
			const held = await holding.watch(ctx);
			const missing = await told.missing.watch(ctx);
			const wanted = await programs.wanted.watch(ctx);
			try {
				opened.start(async () => follow(harnesses.value));
				// What the agents hold decides where they can work, and which servers were made for them.
				held.start(async () => files.refresh());
				missing.start(async (call) => {
					if (call.kind === "value" && call.value) files.resync();
				});
				wanted.start(async (call) => {
					if (call.kind === "value") running.follow(call.value, ctx);
				});
				running.follow(wanted.value, ctx);
				await follow(harnesses.value);
				await untilAborted(ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted)
					reportError("mcp: following the session failed", error, ctx);
			} finally {
				await Promise.all([
					opened.stop(),
					held.stop(),
					missing.stop(),
					wanted.stop(),
					stop?.(),
				]);
				await running.close();
				await files.close();
			}
		});
	});
}
