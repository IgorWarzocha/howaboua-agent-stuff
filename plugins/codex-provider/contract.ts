// Public contract of howaboua.openai-responses (Howaboua Codex) with native `pi.auth`.

import {
	arr,
	bool,
	editor,
	type IdOf,
	method,
	nullable,
	obj,
	oneOf,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	ModelProvider,
	ProviderId,
} from "@earendil-works/pi-roam/v1/providers";
import { CacheDiagnostics } from "./diagnostics/contract.ts";
import { ResetSettings, QuotaSummary } from "./quota/contract.ts";
import { messages } from "./messages.ts";
import { persistent } from "./persistent/contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

export { messages } from "./messages.ts";
export const PersistentMode = persistent.Mode;

/** Operating mode for Howaboua Codex. */
export const ResponsesMode = oneOf("codex", "direct");

/** Operating mode (see `ResponsesMode`). */
export type ResponsesMode = Static<typeof ResponsesMode>;

export const NativeSignIn = obj({ provider: ProviderId, mode: ResponsesMode });
export type NativeSignIn = Static<typeof NativeSignIn>;

/** Preferred answer verbosity sent in `text.verbosity`. */
export const CodexVerbosity = oneOf("low", "medium", "high");

/** Preferred answer verbosity (see `CodexVerbosity`). */
export type CodexVerbosity = Static<typeof CodexVerbosity>;

/** Models that receive verbosity outside Codex transport. */
export const VerbosityScope = oneOf("automatic", "all", "selected");

/** Verbosity scope (see `VerbosityScope`). */
export type VerbosityScope = Static<typeof VerbosityScope>;

/** Processing tier override for a Codex model family. */
export const FastTier = oneOf("off", "priority", "ultrafast");

/** Processing tier override (see `FastTier`). */
export type FastTier = Static<typeof FastTier>;

/** Per-family fast mode configuration matching `pi-codex-provider`. */
export const FastModeConfig = obj({
	astra: FastTier,
	sol: FastTier,
	terra: FastTier,
	luna: FastTier,
	other: FastTier,
});

/** Per-family fast mode configuration (see `FastModeConfig`). */
export type FastModeConfig = Static<typeof FastModeConfig>;

const FastFamily = oneOf("astra", "sol", "terra", "luna", "other");
const FastChoice = obj({ family: FastFamily, tier: FastTier });
const target = { provider: str(), model: str() };
const Rules = arr(obj({ ...target, enabled: bool() }));
const routeFields = {
	rules: Rules,
	proxyResponsesLite: bool(),
	verbosity: CodexVerbosity,
	fast: FastModeConfig,
};
export const CustomRoutes = obj(routeFields);
export type CustomRoutes = Static<typeof CustomRoutes>;

// A user can opt in an existing provider without creating a Howaboua sign-in.
export const CustomRoutesKind = openaiResponsesPlugin.thing("custom-routes", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	input: obj({}),
	seed: { name: "Codex for other providers", input: {} },
	state: routeFields,
	methods: {
		setRule: method(obj({ ...target, enabled: nullable(bool()) }), Rules),
		setProxyResponsesLite: method(obj({ enabled: bool() }), bool()),
		setVerbosity: method(obj({ verbosity: CodexVerbosity }), CodexVerbosity),
		setFast: method(FastChoice, FastModeConfig),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			atLeast: viewer,
			gives: ["rules", "proxyResponsesLite", "verbosity", "fast"],
		},
		configure: {
			label: messages.message("tickEdit"),
			for: "people",
			atLeast: editor,
			gives: [
				"rules",
				"proxyResponsesLite",
				"verbosity",
				"fast",
				"setRule",
				"setProxyResponsesLite",
				"setVerbosity",
				"setFast",
			],
		},
	},
});

/** Minutes between idle requests that keep Astra, Sol and Terra prompts cached. */
export const CacheKeepalive = oneOf("off", "25", "55");
export type CacheKeepalive = Static<typeof CacheKeepalive>;
/** How many minutes Luna prompts are kept cached. */
export const LunaKeepalive = oneOf("off", "5", "10", "15");
export type LunaKeepalive = Static<typeof LunaKeepalive>;
export const LunaKeepaliveInterval = oneOf("2.5", "4.5");
export type LunaKeepaliveInterval = Static<typeof LunaKeepaliveInterval>;
export const Keepalive = obj({
	standard: CacheKeepalive,
	luna: LunaKeepalive,
	lunaInterval: LunaKeepaliveInterval,
});
export type Keepalive = Static<typeof Keepalive>;

/** How a Codex conversation is compacted. `pi`: Roam's readable summary. */
export const CompactionMethod = oneOf("pi", "v2", "both");
export type CompactionMethod = Static<typeof CompactionMethod>;
/** Thousands of tokens of user messages kept beside an encrypted checkpoint. */
export const KeptUserMessages = oneOf("8", "16", "32", "64");
export type KeptUserMessages = Static<typeof KeptUserMessages>;
export const Compaction = obj({
	method: CompactionMethod,
	keep: KeptUserMessages,
});
export type Compaction = Static<typeof Compaction>;

const optionFields = {
	cacheDiagnostics: CacheDiagnostics,
	verbosity: CodexVerbosity,
	verbosityScope: VerbosityScope,
	fast: FastModeConfig,
	codexFeatures: bool(),
	proxyResponsesLite: bool(),
	keepalive: Keepalive,
	compaction: Compaction,
};
/** Options as provider versions 1 and 2 carry them. Released: never edit. */
const OpenAIOptionsV1 = obj({ daybreak: bool(), ...optionFields });

/**
 * Request options persisted separately from `StoredConfig` v2. A null `daybreak` follows the account default.
 * A change of shape needs a new version of the stored options, the provider kind and the status contract.
 */
export const OpenAIOptions = obj({
	daybreak: nullable(bool()),
	...optionFields,
});

/** Request options (see `OpenAIOptions`). */
export type OpenAIOptions = Static<typeof OpenAIOptions>;

const OpenAIResponsesKindV1 = openaiResponsesPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: union([obj({ attempt: AttemptId }), obj({ native: NativeSignIn })]),
	state: {
		nativeSignIn: nullable(NativeSignIn),
		mode: ResponsesMode,
		subagentHeaders: bool(),
		options: OpenAIOptionsV1,
		resets: ResetSettings,
	},
	methods: {
		setResets: method(ResetSettings, ResetSettings),
		refreshUsage: method(obj({}), QuotaSummary),
		setDiagnostics: method(obj({ level: CacheDiagnostics }), CacheDiagnostics),
		setMode: method(obj({ mode: ResponsesMode }), ResponsesMode),
		setDaybreak: method(obj({ enabled: bool() }), bool()),
		setSubagentHeaders: method(obj({ enabled: bool() }), bool()),
		setVerbosity: method(obj({ verbosity: CodexVerbosity }), CodexVerbosity),
		setVerbosityScope: method(obj({ scope: VerbosityScope }), VerbosityScope),
		setFast: method(FastChoice, FastModeConfig),
		setCodexFeatures: method(obj({ enabled: bool() }), bool()),
		setProxyResponsesLite: method(obj({ enabled: bool() }), bool()),
		setKeepalive: method(Keepalive, Keepalive),
		setCompaction: method(Compaction, Compaction),
	},
	ticks: {
		route: {
			label: messages.message("tickRead"),
			for: "agents",
			atLeast: viewer,
			gives: ["mode"],
		},
		manageUsage: {
			label: messages.message("manageUsage"),
			for: "people",
			gives: ["nativeSignIn", "resets", "setResets", "refreshUsage"],
		},
		edit: {
			label: messages.message("tickEdit"),
			atLeast: editor,
			gives: [
				"nativeSignIn",
				"mode",
				"subagentHeaders",
				"options",
				"setMode",
				"setDaybreak",
				"setDiagnostics",
				"setSubagentHeaders",
				"setVerbosity",
				"setVerbosityScope",
				"setFast",
				"setCodexFeatures",
				"setProxyResponsesLite",
				"setKeepalive",
				"setCompaction",
			],
		},
	},
});

/** Version 2 can offer only the latest models. */
const OpenAIResponsesKindV2 = OpenAIResponsesKindV1.evolve((e) =>
	e
		.addState("latestModelsOnly", bool())
		.addMethod("setLatestModelsOnly", obj({ enabled: bool() }), bool())
		.changeTick("edit", {
			gives: [
				"nativeSignIn",
				"mode",
				"subagentHeaders",
				"options",
				"setMode",
				"setDaybreak",
				"setDiagnostics",
				"setSubagentHeaders",
				"setVerbosity",
				"setVerbosityScope",
				"setFast",
				"setCodexFeatures",
				"setProxyResponsesLite",
				"setKeepalive",
				"setCompaction",
				"latestModelsOnly",
				"setLatestModelsOnly",
			],
		}),
);

/**
 * Howaboua Codex model provider kind (`howaboua.openai-responses.provider`). Version 3 lets Daybreak follow the account.
 */
export const OpenAIResponsesKind = OpenAIResponsesKindV2.evolve((e) =>
	e
		.state("options", OpenAIOptions)
		.args("setDaybreak", obj({ enabled: nullable(bool()) }))
		.result("setDaybreak", nullable(bool())),
);

/** A Howaboua Codex provider thing's id. */
export type OpenAIResponsesId = IdOf<typeof OpenAIResponsesKind>;

/** A Howaboua Codex provider thing's id schema. */
export const OpenAIResponsesId = str<OpenAIResponsesId>();

export const FastRules = arr(
	obj({ provider: OpenAIResponsesId, family: FastFamily, tier: FastTier }),
);
export type FastRules = Static<typeof FastRules>;
/** `all` changes every family at once. A null tier removes the rule, leaving the family on the account default. */
export const FastChange = obj({
	provider: OpenAIResponsesId,
	family: oneOf("astra", "sol", "terra", "luna", "other", "all"),
	tier: nullable(FastTier),
});
export type FastChange = Static<typeof FastChange>;

/** The nearest policy applies as a whole, across the session's conversations. */
export const FastModeKind = openaiResponsesPlugin.thing("fast-mode", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	input: obj({ rules: FastRules }),
	seed: { name: "Codex Fast mode", input: { rules: [] } },
	state: { rules: FastRules },
	methods: { setFast: method(FastChange, FastRules) },
	ticks: {
		read: {
			label: messages.message("tickRead"),
			atLeast: viewer,
			gives: ["rules"],
		},
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			atLeast: viewer,
			gives: ["read"],
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			atLeast: editor,
			gives: ["read", "setFast"],
		},
	},
});
