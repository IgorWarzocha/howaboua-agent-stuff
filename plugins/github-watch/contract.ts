// Public contract of howaboua.github-watch: settings kind and worker-callable watch methods.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import {
	AgentTools,
	ConversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { githubWatchPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const DEFAULT_POLL_INTERVAL_MINUTES = 1;
export const DEFAULT_PR_INITIAL_DELAY_MINUTES = 7;
export const DEFAULT_GH_HOST = "github.com";
export const DEFAULT_TIMEOUT_SECONDS = 30;

const summary = {
	url: str(),
	repo: str(),
	kind: oneOf("issue", "pr", "run"),
	number: int(),
	paused: bool(),
	nextCheckAt: int(),
	headSha: opt(str()),
	unresolved: int(),
	error: opt(str()),
	reviewQuota: bool(),
	reviewQuotaCount: opt(int()),
};
export const WatchSummary = obj(summary);
export type WatchSummary = Static<typeof WatchSummary>;

export const Dashboard = obj({
	canControl: bool(),
	watches: arr(
		obj({
			...summary,
			id: str(),
			conversation: ConversationKey,
			lastCheckAt: opt(int()),
			ci: opt(str()),
		}),
	),
});
export type Dashboard = Static<typeof Dashboard>;

export const WebhookSecretSource = oneOf("none", "vault", "env");
export type WebhookSecretSource = Static<typeof WebhookSecretSource>;

export const WebhookAddressKind = oneOf("host", "relay", "none");
export type WebhookAddressKind = Static<typeof WebhookAddressKind>;

/** Install-wide GitHub App webhook secret and public endpoint in This Pi (owner only). */
export const GitHubWatchWebhook = githubWatchPlugin.remote("webhook", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		configured: bool(),
		source: WebhookSecretSource,
		webhookUrl: nullable(str()),
		addressKind: WebhookAddressKind,
	},
	methods: {
		setSecret: method(obj({ secret: str({ min: 1, max: 4096 }) }), nul()),
		clearSecret: method(obj({}), nul()),
	},
});

export const GitHubWatchSettingsInput = obj({
	enabled: opt(bool()),
	repoFilter: opt(str({ max: 2048 })),
	ghHost: opt(str({ max: 256 })),
	postToFeed: opt(bool()),
});
export type GitHubWatchSettingsInput = Static<typeof GitHubWatchSettingsInput>;

/** GitHub Watch settings kind (`howaboua.github-watch.settings`, v7 base retained for evolution). */
const GitHubWatchSettingsKindV7 = githubWatchPlugin.thing("settings", {
	implements: AgentTools,
	version: 7,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		webhookConfigured: bool(),
		enabled: bool(),
		repoFilter: str(),
		ghHost: str(),
		postToFeed: bool(),
	},
	methods: {
		dashboard: method(obj({ session: SessionId }), Dashboard),
		control: method(
			obj({
				session: SessionId,
				id: str(),
				action: oneOf("pause", "resume", "cancel"),
			}),
			bool(),
		),
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setConfig: method(
			obj({
				repoFilter: opt(str({ max: 2048 })),
				ghHost: opt(str({ max: 256 })),
				postToFeed: opt(bool()),
			}),
			obj({
				repoFilter: str(),
				ghHost: str(),
				postToFeed: bool(),
			}),
		),
		watch: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				environment: str(),
				thread: str({ min: 1, max: 512 }),
			}),
			str(),
		),
		status: method(
			obj({ session: SessionId, conversation: ConversationKey }),
			arr(WatchSummary),
		),
		cancel: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				thread: opt(str()),
			}),
			str(),
		),
	},
	ticks: {
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["dashboard", "control"],
			atLeast: editor,
		},
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"enabled",
				"repoFilter",
				"ghHost",
				"postToFeed",
				"watch",
				"status",
				"cancel",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"webhookConfigured",
				"enabled",
				"repoFilter",
				"ghHost",
				"postToFeed",
				"setEnabled",
				"setConfig",
			],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "GitHub Watch", input: {} },
});

/** GitHub Watch settings kind (`howaboua.github-watch.settings`, v8: prefilled make input + webhookConfigured on use). */
export const GitHubWatchSettingsKind = GitHubWatchSettingsKindV7.evolve(
	(e) =>
		e.changeTick("use", {
			gives: [
				"enabled",
				"repoFilter",
				"ghHost",
				"postToFeed",
				"webhookConfigured",
				"watch",
				"status",
				"cancel",
			],
		}),
	{ input: GitHubWatchSettingsInput },
);

export type GitHubWatchSettingsId = IdOf<typeof GitHubWatchSettingsKind>;
export const GitHubWatchSettingsId = str<GitHubWatchSettingsId>();

/** Live reactive watch list for a session's Watch side pane. */
export const WatchDashboard = githubWatchPlugin.remote("dashboard", {
	version: 1,
	params: { session: SessionId, settings: GitHubWatchSettingsId },
	hostAddress: () => Server(),
	admission: obj({ canControl: bool() }),
	state: { dashboard: Dashboard },
	methods: {},
});
