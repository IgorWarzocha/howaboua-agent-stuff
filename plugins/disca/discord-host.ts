import { randomUUID } from "node:crypto";
import {
	chmod,
	lstat,
	mkdir,
	readdir,
	readFile,
	stat,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Conversation, Harness } from "@earendil-works/pi-roam/v1/worker";
import type { AgentSettings, ConnectionStatus } from "./contract.ts";
import type { DiscaConfig } from "./discord/config.ts";
import type { DiscordNapIdle } from "./discord/contracts.ts";
import { DiscordTerminalTurnFailure } from "./discord/inbox/admission.ts";
import {
	DiscordResident,
	type DiscordResidentOptions,
} from "./discord/resident.ts";
import { connectSharedGateway } from "./discord/shared-gateway/connection.ts";
import { ensureDiscordState } from "./discord/state/state.ts";
import type { DiscordOpsReporter } from "./discord/tools/ops-report.ts";
import { windowFull } from "./memory/reminders.ts";
import type { createNaps } from "./naps/nap.ts";
import type { Rest } from "./naps/state.ts";
import { discordContinueKey } from "./turns/requests.ts";
import { discordSession, type PrepareWake } from "./turns/session.ts";
import { createThreadMinds } from "./turns/thread-minds.ts";
import type { DiscordNapWake } from "./discord/contracts.ts";

export type Naps = {
	start(idle: DiscordNapIdle, signal: AbortSignal): Promise<boolean>;
	wake(wake: DiscordNapWake): PrepareWake;
};

export type HostOptions = {
	settings: AgentSettings;
	credentials: { bot: string; bridge: string };
	/** The agent's folder, on the machine Roam's server runs on. */
	home: string;
	harness: Harness;
	conversation: Conversation;
	context: Context;
	naps?: Naps | undefined;
	/** Private housekeeping, whether naps are on or not. */
	housekeeping: Pick<ReturnType<typeof createNaps>, "settle" | "start">;
	opsReport: DiscordOpsReporter;
	wakeWords?: DiscaConfig["wakeWords"];
	restart(): Promise<void>;
	report(message: string): void;
};

/** Transport state lives beside the agent's files, in a folder of its own that Git ignores. */
const statePath = (home: string) => join(home, ".disca");
export const databasePath = (home: string) =>
	join(statePath(home), "discord.sqlite");

function discordConfig({
	settings,
	credentials,
	home,
	wakeWords,
}: HostOptions): DiscaConfig {
	const { discord, name } = settings;
	const dataDir = statePath(home);
	const megabyte = 1024 * 1024;
	const shared = discord.connection === "gateway";
	return {
		name,
		projectRoot: home,
		dataDir,
		configPath: join(home, ".env"),
		assetsDir: join(dataDir, "live-assets"),
		wakeWordsFile: discord.wakeWordsFile,
		...(wakeWords ? { wakeWords } : {}),
		token: credentials.bot,
		ownerId: discord.ownerId || undefined,
		defaultDmUserId: discord.dmUserId || discord.ownerId,
		externalAgentBotId: discord.externalAgentBotId || undefined,
		connector:
			!shared && discord.bridgePort && credentials.bridge
				? {
						port: discord.bridgePort,
						token: credentials.bridge,
						room: discord.bridgeChannelId,
					}
				: undefined,
		sharedGateway: shared
			? {
					port: discord.bridgePort,
					token: credentials.bridge,
					room: discord.bridgeChannelId,
					label: discord.bridgeLabel,
				}
			: undefined,
		allowedUserIds: new Set(
			shared
				? [discord.ownerId, ...discord.allowedUserIds]
				: discord.allowedUserIds,
		),
		channelPolicy: discord.channelPolicy,
		allowedChannelIds: new Set(
			shared ? [discord.bridgeChannelId] : discord.allowedChannelIds,
		),
		excludedChannelIds: new Set(shared ? [] : discord.excludedChannelIds),
		triggerAliases: discord.aliases.length ? [...discord.aliases] : [name],
		discordStatusText: discord.statusText || name,
		discordStatusType: discord.statusType,
		discordChatEnabled: true,
		ambientWakeMinMessages: discord.wakeMin,
		ambientWakeMaxMessages: discord.wakeMax,
		recentContextMessages: 0,
		maxQueue: discord.maxQueue,
		maxAttachmentBytes: discord.maxFileMb * megabyte,
		maxTotalAttachmentBytes: discord.maxTotalMb * megabyte,
		attachmentRetentionDays: discord.retentionDays,
	};
}

/** A private folder for transport state. It never goes into Git and its files stay unreadable to other users. */
async function prepareState(home: string) {
	if (!(await stat(home).catch(() => undefined))?.isDirectory())
		throw new Error("The working folder is not on the machine Roam runs on.");
	const dir = statePath(home);
	await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "EEXIST") throw error;
	});
	// Whoever can write in the folder must not be able to point the bot's state somewhere else.
	for (const name of [".", ...(await readdir(dir))]) {
		const info = await lstat(join(dir, name));
		if (
			info.isSymbolicLink() ||
			!(info.isDirectory() || info.isFile()) ||
			(name === "." && !info.isDirectory())
		)
			throw new Error(`Links are not allowed in ${dir}: ${name}`);
	}
	await chmod(dir, 0o700);
	await mkdir(join(dir, "live-assets"), { recursive: true, mode: 0o700 });
	const ignore = join(dir, ".gitignore");
	if (!(await readFile(ignore, "utf8").catch(() => undefined)))
		await writeFile(ignore, "*\n");
	const database = databasePath(home);
	if (!(await stat(database).catch(() => undefined)))
		await writeFile(database, "", { mode: 0o600, flag: "wx" });
	await ensureDiscordState(database);
	return database;
}

/** One Discord life of the agent: from connect to stop, for one set of settings. */
export async function openDiscord(options: HostOptions) {
	const { conversation, harness, context, naps, housekeeping, settings } =
		options;
	const minds = createThreadMinds(
		harness,
		conversation,
		settings,
		options.report,
	);
	await minds.load(context);
	const { separate, quietMinutes } = settings.threads;
	/** The conversation a channel belongs to, once its housekeeping is over. */
	async function conversationFor(channelId: string, context: Context) {
		const thread = await minds.open(channelId, context);
		const current = thread ?? conversation;
		await housekeeping.settle(current.id, context);
		return { thread, current, session: discordSession(current, harness) };
	}
	async function tidy(
		current: Conversation,
		reason: Rest,
		spellId: string,
		quietSinceMs: number,
		context: Context,
	) {
		const rest = await housekeeping.start(
			current,
			{ spellId, idleSinceMs: quietSinceMs, observedAtMs: Date.now() },
			context,
			reason,
		);
		if (rest.status === "accepted" && !rest.armed)
			options.report(
				"Housekeeping ended without a saved note, so the old window stays.",
			);
	}
	const scoped = (signal: AbortSignal) => withAbortSignal(signal, context);
	const config = discordConfig(options);
	const { sharedGateway } = config;
	const resident = new DiscordResident({
		main: conversation.id,
		config,
		...(sharedGateway
			? {
					connect: (config, hooks) =>
						connectSharedGateway(config, sharedGateway, hooks),
				}
			: {}),
		residentPath: await prepareState(options.home),
		onError: options.report,
		opsReport: options.opsReport,
		restartService: options.restart,
		// A thread that can't branch off is another room of the main conversation.
		onThreadCreated: (thread, signal) =>
			minds.start(thread, scoped(signal)).catch(() => {
				signal.throwIfAborted();
				options.report(
					`The thread ${thread.name} has no train of thought of its own, so it stays in the main conversation.`,
				);
			}),
		onMessage: async (message, signal) => {
			const context = scoped(signal);
			const { session } = await conversationFor(message.channelId, context);
			await session.record(message, context);
		},
		async unansweredReason(turn, signal) {
			const ctx = scoped(signal);
			const current = (await minds.open(turn.channelId, ctx)) ?? conversation;
			const receipt = await current.commit(
				(tx) =>
					tx.submissionByRequest(
						current.id,
						discordContinueKey(turn.requestId),
					),
				ctx,
			);
			return receipt?.type === "continue" && receipt.status === "unanswered"
				? receipt.reason
				: undefined;
		},
		async onTurn(turn, signal) {
			const context = scoped(signal);
			const { session, thread } = await conversationFor(
				turn.channelId,
				context,
			);
			if (thread) await minds.refresh(thread, context);
			const result = await session.continue(
				turn.requestId,
				context,
				turn.napWake && naps && !thread ? naps.wake(turn.napWake) : undefined,
			);
			if (result.status !== "done")
				throw new DiscordTerminalTurnFailure(result.status, result.reason);
			return { text: result.text, entryId: result.answerId };
		},
		async onTurnEnd(turn, signal) {
			const context = scoped(signal);
			const { current } = await conversationFor(turn.channelId, context);
			if (await current.commit((tx) => windowFull(tx, current.id), context))
				await tidy(current, "full", randomUUID(), Date.now(), context);
		},
		onReady: () => void minds.bringHome(context),
		...(separate
			? {
					threads: {
						quietMs: quietMinutes * 60_000,
						async onQuiet({ thread, spellId, quietSinceMs }, signal) {
							const context = scoped(signal);
							const mind = await minds.open(thread, context);
							if (!mind) return;
							await tidy(mind, "thread", spellId, quietSinceMs, context);
							void minds.bringHome(options.context);
						},
					} satisfies DiscordResidentOptions["threads"],
				}
			: {}),
		...(naps
			? {
					onNapIdle: (idle: DiscordNapIdle, signal: AbortSignal) =>
						naps.start(idle, signal),
				}
			: {}),
	});
	return {
		resident,
		isThread: minds.is,
		status(): ConnectionStatus {
			const state = resident.status();
			return {
				connection: state.connection,
				paused: state.intakePaused,
				queued: state.queued,
				missed: state.missed,
				active: state.activeRequestId !== undefined,
				napping: state.napping,
				held: state.holdReason ?? null,
				heldRequest: state.holdReason ? (state.activeRequestId ?? null) : null,
				uncertain: resident.uncertainKeys(),
				error: state.error ?? null,
			};
		},
	};
}
export type DiscordLife = Awaited<ReturnType<typeof openDiscord>>;
