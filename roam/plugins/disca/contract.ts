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
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	whileFollowed,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { upgradeSettings } from "./defaults.ts";
import { CHANNEL_POLICIES } from "./discord/config.ts";
import { DISCORD_STATUS_TYPES, MAX_STATUS_LENGTH } from "./discord/presence.ts";
import { messages } from "./messages.ts";
import { discaPlugin } from "./plugin.ts";
import { AdoptPage } from "./shared/roam-resident/page-contract.ts";

const DiscordId = str({ max: 20 });
const Ids = arr(DiscordId, { max: 200 });

export const DiscordSettings = obj({
	enabled: bool(),
	/** `own`: this session connects the bot. `gateway`: another program holds the connection for one channel. */
	connection: oneOf("own", "gateway"),
	ownerId: DiscordId,
	dmUserId: DiscordId,
	allowedUserIds: Ids,
	channelPolicy: oneOf(...CHANNEL_POLICIES),
	allowedChannelIds: Ids,
	excludedChannelIds: Ids,
	aliases: arr(str({ min: 1, max: 80 }), { max: 50 }),
	wakeWordsFile: str({ max: 400 }),
	statusText: str({ max: MAX_STATUS_LENGTH }),
	statusType: oneOf(...DISCORD_STATUS_TYPES),
	wakeMin: int({ min: 1, max: 100 }),
	wakeMax: int({ min: 1, max: 100 }),
	maxQueue: int({ min: 1, max: 1000 }),
	maxFileMb: int({ min: 1, max: 100 }),
	maxTotalMb: int({ min: 1, max: 500 }),
	retentionDays: int({ min: 1, max: 3650 }),
	/** The local connection shared with Agent Bridge: offered with `own`, used with `gateway`. Port 0 is off. */
	bridgePort: int({ min: 0, max: 65535 }),
	bridgeChannelId: DiscordId,
	/** With `gateway`: who is speaking, put in front of every post. Agent Bridge takes: Sam's Disca. */
	bridgeLabel: str({ max: 66 }),
	/** Another bot whose marked posts are other agents talking, never people. */
	externalAgentBotId: DiscordId,
});
export type DiscordSettings = Static<typeof DiscordSettings>;

/** How many tokens a conversation may hold before it starts fresh. */
const ContextTokens = int({ min: 16_000, max: 1_000_000 });
export const REASONING = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;
/** Null: the model the session uses. */
export const SideModel = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>() }),
);
export type SideModel = Static<typeof SideModel>;

export const AgentSettings = obj({
	name: str({ min: 1, max: 32 }),
	files: arr(str({ min: 1, max: 4096 }), { max: 20 }),
	timeZone: str({ min: 1, max: 60 }),
	naps: bool(),
	dreams: bool(),
	/** A command run in the agent's folder once a nap's journal is saved. Empty: none. */
	afterNap: str({ max: 1000 }),
	/** For the main conversation. */
	contextTokens: ContextTokens,
	threads: obj({
		/** Each thread thinks for itself. Off: threads are rooms of the main conversation. */
		separate: bool(),
		contextTokens: ContextTokens,
		/** How long a thread is quiet before the agent saves its notes and starts it fresh. */
		quietMinutes: int({ min: 1, max: 1440 }),
	}),
	/** What threads and dreams run on. */
	side: obj({
		model: SideModel,
		reasoning: nullable(oneOf(...REASONING)),
	}),
	discord: DiscordSettings,
});
export type AgentSettings = Static<typeof AgentSettings>;

/** How many characters owner-locked Hard Rules may hold. */
export const DISCA_RULES_MAX = 16_000;
export const DiscaRules = str({ max: DISCA_RULES_MAX });

export const DISCA_PAGES = [
	"identity",
	"workingRules",
	"members",
	"curious",
	"emoji",
	"wakeWords",
] as const;
export type DiscaPage = (typeof DISCA_PAGES)[number];

export const DiscaPages = obj({
	identity: DocumentId,
	workingRules: DocumentId,
	members: DocumentId,
	curious: DocumentId,
	emoji: DocumentId,
	wakeWords: DocumentId,
});
export type DiscaPages = Static<typeof DiscaPages>;

export const EMPTY_DISCA_PAGES: DiscaPages = {
	identity: "" as DocumentId,
	workingRules: "" as DocumentId,
	members: "" as DocumentId,
	curious: "" as DocumentId,
	emoji: "" as DocumentId,
	wakeWords: "" as DocumentId,
};

/** Safe operational knobs an agent may tune in Roam; never secrets, owner, rooms, people or limits. */
export const TuneSettings = obj({
	timeZone: opt(str({ min: 1, max: 60 })),
	naps: opt(bool()),
	dreams: opt(bool()),
	contextTokens: opt(ContextTokens),
	threads: opt(
		obj({
			separate: opt(bool()),
			contextTokens: opt(ContextTokens),
			quietMinutes: opt(int({ min: 1, max: 1440 })),
		}),
	),
	discord: opt(
		obj({
			statusText: opt(str({ max: MAX_STATUS_LENGTH })),
			statusType: opt(oneOf(...DISCORD_STATUS_TYPES)),
			wakeMin: opt(int({ min: 1, max: 100 })),
			wakeMax: opt(int({ min: 1, max: 100 })),
			aliases: opt(arr(str({ min: 1, max: 80 }), { max: 50 })),
		}),
	),
});
export type TuneSettings = Static<typeof TuneSettings>;

/** Which secrets are saved. Their values never leave the vault through these settings. */
export const SavedSecrets = obj({ bot: bool(), bridge: bool() });
export const SecretName = oneOf("bot", "bridge");

/** What the session's worker needs to connect. */
export const Credentials = obj({ bot: str(), bridge: str() });

/** What Discord says about the bot: enough to set it up without copying an ID. */
export const Surroundings = obj({
	bot: str(),
	/** Whether it may read what people write. */
	reads: bool(),
	/** Who made it. */
	owner: nullable(obj({ id: str(), name: str() })),
	invite: str(),
	page: str(),
	servers: arr(
		obj({
			id: str(),
			name: str(),
			channels: arr(obj({ id: str(), name: str(), category: str() })),
		}),
	),
});
export type Surroundings = Static<typeof Surroundings>;

const DiscaKindV1 = discaPlugin.thing("settings", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: editor },
	override: true,
	state: {
		settings: AgentSettings,
		saved: SavedSecrets,
		home: nullable(SessionId),
	},
	methods: {
		save: method(obj({ settings: AgentSettings }), nul()),
		setSecret: method(
			obj({ name: SecretName, value: str({ max: 200 }) }),
			nul(),
		),
		/** Reads an old bot's .env on Roam's own machine: tokens go to the vault, the rest into these settings. */
		importEnv: method(obj({ path: str({ min: 1, max: 4096 }) }), arr(str())),
		/** The one session the agent and its bot live in. */
		moveIn: method(obj({ session: nullable(SessionId) }), nul()),
		credentials: method(obj({ session: SessionId }), Credentials),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["settings", "saved", "home", "credentials"],
			atLeast: viewer,
		},
		read: {
			label: messages.message("tickRead"),
			for: "people",
			gives: ["settings", "saved", "home"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "save", "setSecret", "importEnv", "moveIn"],
			atLeast: admin,
		},
	},
	input: obj({}),
});
/** Version 2 asks Discord who made the bot and which rooms it sees. */
const DiscaKindV2 = DiscaKindV1.evolve((e) =>
	e
		.addMethod("lookAround", obj({}), Surroundings)
		.addMethod("allowReading", obj({}), nul())
		.changeTick("configure", {
			gives: [
				"read",
				"save",
				"setSecret",
				"importEnv",
				"moveIn",
				"lookAround",
				"allowReading",
			],
		}),
);
/** Version 3 adds owner-locked Hard Rules, Roam Pages, disk import, and safe agent tuning. */
const DiscaKindV3 = DiscaKindV2.evolve((e) =>
	e
		.addState("hardRules", DiscaRules)
		.addState("pages", DiscaPages)
		.addMethod("setHardRules", obj({ rules: DiscaRules }), nul())
		.addMethod(
			"ensurePages",
			obj({ session: SessionId, name: opt(str({ min: 1, max: 32 })) }),
			DiscaPages,
		)
		.addMethod(
			"importDiskPages",
			obj({ session: SessionId, folder: str({ min: 1, max: 4096 }) }),
			obj({ imported: arr(str()), skipped: arr(str()) }),
		)
		.addMethod("tune", TuneSettings, nul())
		.changeTick("use", {
			gives: [
				"settings",
				"saved",
				"home",
				"credentials",
				"hardRules",
				"pages",
				"ensurePages",
				"tune",
			],
		})
		.changeTick("read", {
			gives: ["settings", "saved", "home", "hardRules", "pages"],
		})
		.changeTick("configure", {
			gives: [
				"read",
				"save",
				"setSecret",
				"importEnv",
				"moveIn",
				"lookAround",
				"allowReading",
				"setHardRules",
				"ensurePages",
				"importDiskPages",
				"tune",
			],
		}),
);
const DiscaKindV4 = DiscaKindV3.evolve((e) =>
	e.addMethod("adoptPage", AdoptPage, nul()).changeTick("configure", {
		gives: [
			"read",
			"save",
			"setSecret",
			"importEnv",
			"moveIn",
			"lookAround",
			"allowReading",
			"setHardRules",
			"ensurePages",
			"importDiskPages",
			"tune",
			"adoptPage",
		],
	}),
);
const DiscaKindV5 = DiscaKindV4.evolve((e) =>
	e
		.addMethod(
			"saveDream",
			obj({
				markdown: str({ min: 1, max: 128000 }),
				spell: str({ min: 1, max: 256 }),
			}),
			DocumentId,
		)
		.changeTick("use", {
			gives: [
				"settings",
				"saved",
				"home",
				"credentials",
				"hardRules",
				"pages",
				"ensurePages",
				"tune",
				"saveDream",
			],
		}),
);
export const DiscaKind = DiscaKindV5.evolve((e) =>
	e
		.addMethod(
			"deliveryStorage",
			obj({
				session: SessionId,
				folder: nullable(str({ min: 1 })),
				prepared: bool(),
			}),
			obj({ managed: bool(), existing: bool() }),
		)
		.changeTick("use", {
			gives: [
				"settings",
				"saved",
				"home",
				"credentials",
				"hardRules",
				"pages",
				"ensurePages",
				"tune",
				"saveDream",
				"deliveryStorage",
			],
		}),
);
export type DiscaId = IdOf<typeof DiscaKind>;
export const DiscaId = str<DiscaId>();

export const ConnectionStatus = obj({
	connection: str(),
	paused: bool(),
	queued: int(),
	missed: obj({ total: int(), directed: int(), unavailable: int() }),
	active: bool(),
	napping: bool(),
	/** Why no new turn starts, and the turn or sends it is about. */
	held: nullable(str()),
	heldRequest: nullable(str()),
	uncertain: arr(str()),
	error: nullable(str()),
});
export type ConnectionStatus = Static<typeof ConnectionStatus>;

/** The live agent in its session: what the settings page shows and the operator's controls. */
export const DiscaSession = discaPlugin.remote("session", {
	version: 3,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { status: whileFollowed(nullable(ConnectionStatus)) },
	methods: {
		feedWake: method(obj({ text: str(), requestId: str() }), nul()),
		control: method(
			union([
				obj({ action: oneOf("pause", "resume", "reconnect", "discard") }),
				obj({ action: oneOf("acknowledge"), key: str({ max: 200 }) }),
			]),
			nul(),
		),
	},
	ticks: {
		read: { gives: ["status"] },
		wake: { gives: ["feedWake"] },
		configure: { gives: ["read", "control"] },
	},
});

const ConnectInput = obj({
	thing: DiscaId,
	workspace: WorkspaceId,
	session: SessionId,
	settings: AgentSettings,
	envFile: opt(str({ max: 4096 })),
});

/** The agent asks a person to connect its bot. The token is typed into the form and never reaches the agent. */
export const ConnectRequest = discaPlugin.request("connect", {
	version: 2,
	migrate: {
		input: (old) => {
			const before = old as unknown as Static<typeof ConnectInput>;
			return { ...before, settings: upgradeSettings(before.settings) };
		},
		answer: () => ({}),
	},
	input: ConnectInput,
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: admin },
	describe: ({ settings }) => `Connect ${settings.name} to Discord`,
	waiting: "Waiting for a person to connect the bot",
});
