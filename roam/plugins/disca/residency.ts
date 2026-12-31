import {
	type Context,
	type SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type {
	OpenHarness,
	SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { AgentSettings, DiscaPages } from "./contract.ts";
import type { DiscaConfig } from "./discord/config.ts";
import {
	type DiscordLife,
	type HostOptions,
	openDiscord,
} from "./discord-host.ts";
import { prepareState } from "./delivery-storage.ts";
import type { LiveStatus } from "./live-status.ts";
import type { createNight } from "./naps/night.ts";
import { opsReport } from "./ops/report.ts";
import { missing } from "./setup/check.ts";
import { loadSideModel } from "./turns/side-agent.ts";

const SETTLE_MS = 1_500;
const RETRY_MS = 30_000;

/** Everything a connection depends on, as it is right now. */
type Situation = {
	open: OpenHarness;
	main: ConversationId;
	location: readonly [Location | null, Location | null | undefined];
	settings: AgentSettings;
	home: SessionId | null;
	saved: { bot: boolean; bridge: boolean };
	pages(): DiscaPages;
	wakeWords?: DiscaConfig["wakeWords"];
	storage(
		folder: string | undefined,
		prepared: boolean,
	): Promise<{ managed: boolean; existing: boolean }>;
	credentials(context: Context): Promise<HostOptions["credentials"]>;
};

type Options = {
	session: SessionId;
	live: Context;
	objects(): SessionObjects | undefined;
	situation(): Situation | undefined;
	workerDir: string;
	folder(): Promise<string | undefined>;
	night: ReturnType<typeof createNight>;
	housekeeping: HostOptions["housekeeping"];
	status: LiveStatus;
	/** A connection began or ended. Its tools and directions come and go with it. */
	living(life: DiscordLife | undefined): void;
};

/** Decides whether this session's agent should be on Discord, and keeps it so. */
export function createResidency(options: Options) {
	const { session, live, status } = options;
	let stopping = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let life: DiscordLife | undefined;
	let current: string | undefined;
	let work = Promise.resolve();

	async function stop() {
		const last = life;
		life = undefined;
		current = undefined;
		// Disconnect before anything that can fail. A connection left behind is a second agent on the same bot.
		await last?.resident.stop().catch(() => {});
		// Once the plugin is on its way out these belong to nobody.
		if (stopping) return;
		options.living(undefined);
		status.publish();
	}

	async function start(
		{ open, main, settings, pages, wakeWords, storage, credentials }: Situation,
		wanted: string,
	) {
		await open.ready(live);
		await loadSideModel(settings.side, open, main, options.objects(), live);
		const folder = await options.folder();
		const conversation = await open.durable.conversation(main, live);
		if (!conversation) throw new Error("The session has no conversation yet.");
		const plan = await storage(folder, false);
		const database = await prepareState(options.workerDir, folder, plan);
		const confirmed = await storage(folder, true);
		if (confirmed.managed !== plan.managed)
			throw new Error("Discord storage changed. Reconnect.");
		const checkProject = async () => {
			if (!folder || folder !== (await options.folder()))
				throw new Error(
					"The working folder changed. Wait for Discord to reconnect.",
				);
		};
		const next = await openDiscord({
			settings,
			credentials: await credentials(live),
			folder,
			database,
			checkProject,
			harness: open.durable,
			conversation,
			context: live,
			...(wakeWords ? { wakeWords } : {}),
			opsReport: (since, context) =>
				opsReport(open.durable, conversation, database, since, context),
			restart: async () => {
				current = undefined;
				look();
			},
			report: status.note,
			housekeeping: options.housekeeping,
			naps: settings.naps
				? options.night(
						open.durable,
						conversation,
						async () =>
							folder && (await options.folder()) === folder
								? folder
								: undefined,
						settings,
						pages,
						live,
					)
				: undefined,
		});
		life = next;
		current = wanted;
		// The tools and directions have to be there before the first turn.
		options.living(next);
		status.note(null);
		await next.resident.start();
		status.publish();
	}

	async function settle() {
		if (stopping) return;
		const now = options.situation();
		const wanted =
			now && now.home === session && now.settings.discord.enabled
				? JSON.stringify([now.main, now.location, now.settings, now.saved])
				: undefined;
		if (wanted === current) return;
		await stop();
		if (wanted === undefined || !now) return status.note(null);
		const lacking = missing(now.settings, now.saved);
		if (lacking.length) {
			current = wanted;
			return status.note(`Still needed: ${lacking.join(", ")}.`);
		}
		try {
			await start(now, wanted);
		} catch (error) {
			await stop();
			status.note(error instanceof Error ? error.message : "Could not start.");
			// The network or Discord may come back. Settings that are wrong wait for a change.
			timer = setTimeout(look, RETRY_MS);
			timer.unref();
		}
	}

	/** Something it depends on changed. */
	function look() {
		if (stopping) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			work = work.then(settle, settle);
		}, SETTLE_MS);
	}

	return {
		look,
		async run() {
			look();
			const beat = setInterval(status.publish, 5_000);
			beat.unref();
			try {
				await untilAborted(live);
			} finally {
				stopping = true;
				clearTimeout(timer);
				clearInterval(beat);
				await work.catch(() => {});
				await stop();
			}
		},
	};
}
