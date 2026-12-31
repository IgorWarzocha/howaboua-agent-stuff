import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Context } from "@earendil-works/pi-roam/v1";
import { discordInstructions } from "../prompt.ts";
import type { DiscaConfig } from "../config.ts";
import {
	discordControlTool,
	type DiscordControlAction,
	type DiscordControlStatus,
} from "./control.ts";
import type { DiscordThreadTransport } from "../threads/thread-transport.ts";
import { SHARED_GATEWAY_INSTRUCTIONS } from "../shared-gateway/connection.ts";
import type { DiscordInbox } from "../inbox/inbox.ts";
import type { DiscordOutput } from "../delivery/output-delivery.ts";
import type { DiscordManagedThreads } from "../threads/managed-threads.ts";
import {
	discordOpsReportTool,
	OWNER_DM_REQUIRED,
	type DiscordOpsReporter,
} from "./ops-report.ts";
import { discordSurfaceAllowed } from "../policy.ts";
import type { DiscordPresenceUpdate } from "../presence.ts";
import type { ServerEmoji } from "../server-emoji.ts";
import { emojiDrawerTool } from "./emoji-drawer.ts";
import { discordStatusTool, type DiscordStatusToolResult } from "./status.ts";
import { createThreadTools } from "./thread-tools.ts";
import { discordSendTool } from "./tool.ts";

type Options = {
	main: ConversationId;
	followUpReady(): boolean;
	config: DiscaConfig;
	signal: AbortSignal;
	opsReport?: DiscordOpsReporter | undefined;
	transport():
		| {
				inbox: DiscordInbox;
				output: DiscordOutput;
				threads: DiscordManagedThreads;
		  }
		| undefined;
	workshop(): boolean;
	accepting(): boolean;
	foreground(): boolean;
	online(): boolean;
	threadPort(): DiscordThreadTransport | undefined;
	serverEmoji(): readonly ServerEmoji[];
	setPaused(pause: boolean, authorize: () => void): Promise<void>;
	scheduleReconnect(): void;
	scheduleRestart(): void;
	status(): DiscordControlStatus;
	updatePresence(
		input: DiscordPresenceUpdate,
	): Promise<DiscordStatusToolResult>;
};

/** Model-facing authority. Local console controls never get authority from a model turn. */
export function bindResidentTools(options: Options) {
	async function control(
		action: DiscordControlAction,
		requestId: string,
		signal?: AbortSignal,
	) {
		if (action !== "status") {
			const authorize = () => {
				signal?.throwIfAborted();
				const inbox = options.transport()?.inbox;
				if (
					!inbox ||
					!requestId ||
					!options.foreground() ||
					inbox.turns.active()?.requestId !== requestId ||
					!inbox.turns.activeOwnerDirected()
				) {
					throw new Error(
						"Only the current verified owner-directed Discord turn can use this action. For a held queue, check status and ask an operator to use Disca settings.",
					);
				}
			};
			if (action === "pause" || action === "resume")
				await options.setPaused(action === "pause", authorize);
			else {
				authorize();
				if (action === "restart") options.scheduleRestart();
				else options.scheduleReconnect();
			}
		}
		return options.status();
	}

	function threadTools(requestId: string, signal?: AbortSignal) {
		const active = () => {
			const transport = options.transport();
			const turn = transport?.inbox.turns.active();
			if (
				!transport ||
				!options.foreground() ||
				!options.online() ||
				!turn?.sessionWake ||
				turn.requestId !== requestId ||
				turn.audience !== "room" ||
				transport.inbox.turns.final(requestId) ||
				transport.threads.parentOf(turn.channelId) !== undefined ||
				!discordSurfaceAllowed(options.config, turn.channelId, false)
			) {
				throw new Error(
					"Thread actions require the exact active Discord parent room turn.",
				);
			}
			return turn;
		};
		active();
		const threads = options.transport()?.threads;
		const port = options.threadPort();
		if (!threads || !port)
			throw new Error("Discord thread actions are unavailable.");
		return {
			threads,
			port,
			active,
			lifetime: signal
				? AbortSignal.any([signal, options.signal])
				: options.signal,
		};
	}

	const send = discordSendTool(
		options.main,
		async (input, requestId, taskId, signal) => {
			if (options.workshop())
				throw new Error(
					"Discord sends are unavailable during a private operator turn.",
				);
			const transport = options.transport();
			if (!transport || !options.accepting())
				throw new Error("Discord is not connected.");
			const { turns } = transport.inbox;
			const checkOrigin = () => {
				signal?.throwIfAborted();
				if (requestId === undefined) {
					if (
						options.workshop() ||
						!options.accepting() ||
						options.transport() !== transport ||
						!options.followUpReady() ||
						turns.active()
					)
						throw new Error(
							"Discord follow-ups require an idle, connected Discord session.",
						);
					return;
				}
				if (
					options.workshop() ||
					!options.accepting() ||
					options.transport() !== transport ||
					!options.foreground() ||
					turns.active()?.requestId !== requestId ||
					turns.final(requestId)
				) {
					throw new Error(
						"Only the originating Discord turn can authorize this send.",
					);
				}
			};
			checkOrigin();
			return transport.output.sendFromTool(input, taskId, signal, checkOrigin);
		},
	);
	const reporter = options.opsReport;
	const report =
		reporter &&
		discordOpsReportTool(async (requestId, sinceMs, context: Context) => {
			if (
				!options.foreground() ||
				!options.online() ||
				!options.transport()?.inbox.turns.activeOwnerDm(requestId)
			)
				throw new Error(OWNER_DM_REQUIRED);
			return reporter(sinceMs, context).catch(() => {
				throw new Error("Could not read the operations report.");
			});
		});
	const threads = createThreadTools({
		create(requestId, taskId, input, signal) {
			const { threads, port, active, lifetime } = threadTools(
				requestId,
				signal,
			);
			return threads.create(port, active, taskId, input, lifetime);
		},
		inspect(requestId, input, signal) {
			const { threads, port, active, lifetime } = threadTools(
				requestId,
				signal,
			);
			return threads.inspect(port, active, input, lifetime);
		},
	});

	if (options.config.sharedGateway)
		return {
			tools: [send, discordControlTool(control)] as HarnessTool[],
			instructions: SHARED_GATEWAY_INSTRUCTIONS,
		};

	const tools: HarnessTool[] = [
		send,
		discordControlTool(control),
		discordStatusTool(options.updatePresence),
		emojiDrawerTool(
			options.config.workspaceAssets ? options.config.assetsDir : undefined,
			options.serverEmoji,
		),
		...(report ? [report] : []),
		...threads,
	];
	const instructions = discordInstructions(
		!!options.config.projectRoot,
		options.config.workspaceAssets,
	);
	return {
		tools,
		instructions: report
			? `${instructions} When your owner asks how things are running in a verified DM, use backstage_report. Keep the findings in that DM.`
			: instructions,
	};
}
