import {
	allow,
	bool,
	constant,
	contribute,
	defineFacet,
	deny,
	forbidden,
	obj,
	type PiRoamPrincipal,
	type SessionId,
	str,
	ThingsList,
	until,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	SessionAccess,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { serveRepositoryAlerts } from "./alerts/server.ts";

import {
	DEFAULT_GH_HOST,
	DEFAULT_POLL_INTERVAL_MINUTES,
	DEFAULT_PR_INITIAL_DELAY_MINUTES,
	DEFAULT_TIMEOUT_SECONDS,
	GitHubWatchSettingsKind,
	WatchDashboard,
} from "./contract.ts";
import {
	FeedBridge,
	type FeedBridgeService,
} from "./shared/roam-feed-actors/bridge.ts";
import {
	RoutineEvents,
	type RoutineEventsService,
} from "./shared/roam-routines/events.ts";
import { serveStore, WatchStore } from "./polling/store.ts";
import { row, type Stored } from "./polling/schedule.ts";
import { type RoamContext, githubWatchPlugin } from "./plugin.ts";
import { serveWebhook, WebhookState } from "./webhook/webhook.ts";
import { githubHost } from "./shared/targets.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const defaults = {
	enabled: true,
	repoFilter: "",
	ghHost: DEFAULT_GH_HOST,
	postToFeed: false,
};
const SettingsValue = githubWatchPlugin.thingValue(
	GitHubWatchSettingsKind,
	"config",
	{
		version: 4,
		schema: obj({
			enabled: bool(),
			repoFilter: str(),
			ghHost: str(),
			postToFeed: bool(),
		}),
		empty: defaults,
		migrate(old, from) {
			if (
				(from !== 1 && from !== 2 && from !== 3) ||
				!old ||
				typeof old !== "object" ||
				Array.isArray(old)
			)
				throw new Error("Invalid GitHub Watch settings migration");
			const { enabled, repoFilter, ghHost, postToFeed } = {
				...defaults,
				...old,
			};
			return { enabled, repoFilter, ghHost, postToFeed };
		},
	},
);

function requireOwner(
	principal: PiRoamPrincipal | undefined,
	session: SessionId,
) {
	if (principal?.kind !== "worker" || principal.session !== session) {
		throw forbidden(
			"Only the watching session's worker can manage its watches",
		);
	}
}

async function sessionAccess(session: SessionId, ctx: RoamContext) {
	const principal = ctx.principal;
	if (principal?.kind !== "person") throw forbidden("People only");
	const access = await ctx.get(SessionAccess, {
		session,
		callerKey: callerKey(principal),
	});
	const grant = await until(access.answer, (value) => value !== undefined, ctx);
	if (!grant?.ticks.includes("read"))
		throw forbidden("Session read access required");
	return grant.ticks.includes("send");
}

async function readPostToFeed(w: Stored, ctx: RoamContext): Promise<boolean> {
	const workspace = w.session as unknown as WorkspaceId;
	const list = await ctx.get(ThingsList, {
		workspace,
		kind: GitHubWatchSettingsKind.name,
		from: "",
	});
	const listed = await list.list.watch(ctx);
	let ownerWorkspace = workspace;
	try {
		const match = listed.value.rows.find((item) => item.thing === w.settings);
		if (match?.from) ownerWorkspace = match.from;
	} finally {
		await listed.stop();
	}
	const held = await ctx.get(GitHubWatchSettingsKind.contract, {
		workspace: ownerWorkspace,
		thing: w.settings,
	});
	const flag = held.postToFeed;
	if (!flag) return defaults.postToFeed;
	return await until(flag, (v) => v !== undefined, ctx);
}

export default defineFacet((host, self) => {
	let feedBridge: FeedBridgeService | undefined;
	serveRepositoryAlerts(host, () => feedBridge);
	let routineEvents: RoutineEventsService | undefined;
	contribute(host, githubWatchPlugin.id("feed-bridge"), (part) => {
		const bridge = part.registry(FeedBridge);
		part.on(bridge, ({ value }) => {
			feedBridge = value;
		});
		part.onLive(async (ctx) => {
			feedBridge = bridge.value;
			try {
				await untilAborted(ctx);
			} finally {
				feedBridge = undefined;
			}
		});
	});
	contribute(host, githubWatchPlugin.id("routine-events"), (part) => {
		const events = part.registry(RoutineEvents);
		part.on(events, ({ value }) => {
			routineEvents = value;
		});
		part.onLive(async (ctx) => {
			routineEvents = events.value;
			try {
				await untilAborted(ctx);
			} finally {
				routineEvents = undefined;
			}
		});
	});
	serveStore(
		host,
		{
			bridge: () => feedBridge,
			postToFeed: readPostToFeed,
		},
		{
			routines: () => routineEvents,
		},
	);
	serveWebhook(host, async (event, ctx) => {
		const store = await ctx.get(WatchStore, {});
		await store.nudge(event, ctx);
	});
	self.contribute(SessionRemoved, async (session, ctx) => {
		const store = await ctx.get(WatchStore, {});
		await store.removeSession({ session }, ctx);
	});

	host.serve(
		WatchDashboard,
		({ session, settings }, _principal, { canControl }, object) => {
			const store = object.get(WatchStore, {});
			return {
				dashboard: object.derive([store.items], ([items]) => ({
					canControl,
					watches: items
						.filter((w) => w.session === session && w.settings === settings)
						.map(row),
				})),
			};
		},
		{
			admit: ({ session }, principal, admitting) => {
				if (principal.kind !== "person") return constant(deny("People only"));
				const { answer } = admitting.get(SessionAccess, {
					session,
					callerKey: callerKey(principal),
				});
				return admitting.derive([answer], ([grant]) =>
					grant?.ticks.includes("read")
						? allow({ canControl: grant.ticks.includes("send") })
						: deny("Session read access required"),
				);
			},
		},
	);

	thingServer(host, GitHubWatchSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			const base = await inheritedSettings(
				GitHubWatchSettingsKind,
				made,
				defaults,
				ctx,
			);
			const input = made.input;
			await SettingsValue.start(
				made.thing,
				{
					enabled: input.enabled ?? base.enabled,
					repoFilter:
						input.repoFilter !== undefined
							? input.repoFilter.trim()
							: base.repoFilter,
					ghHost:
						input.ghHost !== undefined
							? githubHost(input.ghHost.trim() || DEFAULT_GH_HOST)
							: base.ghHost,
					postToFeed: input.postToFeed ?? base.postToFeed,
				},
				ctx,
			);
		},
		implement: ({ thing, workspace, self: objSelf }) => {
			const settings = SettingsValue.at(objSelf, thing);
			const store = objSelf.get(WatchStore, {});
			const webhook = objSelf.get(WebhookState, {});
			return {
				enabled: () => objSelf.derive([settings.value], ([s]) => s.enabled),
				webhookConfigured: () =>
					objSelf.derive(
						[settings.value, webhook.configured],
						([s, configured]) => s.ghHost === DEFAULT_GH_HOST && configured,
					),
				repoFilter: () =>
					objSelf.derive([settings.value], ([s]) => s.repoFilter),
				ghHost: () => objSelf.derive([settings.value], ([s]) => s.ghHost),
				postToFeed: () =>
					objSelf.derive([settings.value], ([s]) => s.postToFeed),
				dashboard: async ({ session }, ctx) => {
					if (workspace !== session)
						throw forbidden("Open GitHub Watch in the selected session");
					const canControl = await sessionAccess(session, ctx);
					return store.dashboard(
						{
							session,
							settings: thing,
							canControl,
						},
						ctx,
					);
				},
				control: async (input, ctx) => {
					if (workspace !== input.session)
						throw forbidden("Open GitHub Watch in the selected session");
					if (!(await sessionAccess(input.session, ctx)))
						throw forbidden("Session send access required");
					if (input.action === "resume" && !settings.value.value.enabled)
						throw forbidden("GitHub Watch is disabled");
					return store.control({ ...input, settings: thing }, ctx);
				},
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setConfig: async (input, ctx) => {
					let saved;
					await settings.update((draft) => {
						if (input.repoFilter !== undefined)
							draft.repoFilter = input.repoFilter.trim();
						if (input.ghHost !== undefined)
							draft.ghHost = githubHost(input.ghHost.trim() || DEFAULT_GH_HOST);
						if (input.postToFeed !== undefined)
							draft.postToFeed = input.postToFeed;
						saved = {
							repoFilter: draft.repoFilter,
							ghHost: draft.ghHost,
							postToFeed: draft.postToFeed,
						};
						return draft;
					}, ctx);
					if (!saved) throw new Error("Settings not saved");
					return saved;
				},
				watch: async (input, ctx) => {
					requireOwner(ctx.principal, input.session);
					const cfg = settings.value.value;
					if (!cfg.enabled) throw forbidden("GitHub Watch is disabled");
					return store.watch(
						{
							...input,
							host: cfg.ghHost,
							timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
							settings: thing,
							pollIntervalMinutes: DEFAULT_POLL_INTERVAL_MINUTES,
							prInitialDelayMinutes: DEFAULT_PR_INITIAL_DELAY_MINUTES,
						},
						ctx,
					);
				},
				status: async (input, ctx) => {
					requireOwner(ctx.principal, input.session);
					return store.status(input, ctx);
				},
				cancel: async (input, ctx) => {
					requireOwner(ctx.principal, input.session);
					return store.cancel(
						{ ...input, host: settings.value.value.ghHost },
						ctx,
					);
				},
			};
		},
	});
});
