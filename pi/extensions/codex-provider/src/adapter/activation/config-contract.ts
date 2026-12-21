import type { ModelScopeOverrides } from "./model-scope.ts";

export const PROVIDER_CONFIG_BASENAME = "pi-codex-provider.json";

export type CodexVerbosity = "low" | "medium" | "high";
export const RESPONSES_VERBOSITY_SCOPES = [
	"automatic",
	"all",
	"selected",
] as const;
export type ResponsesVerbosityScope =
	(typeof RESPONSES_VERBOSITY_SCOPES)[number];
export const FAST_MODE_FAMILIES = ["astra", "sol", "terra", "luna"] as const;
export type FastModeFamily = (typeof FAST_MODE_FAMILIES)[number];
export type FastModeConfig = Record<
	FastModeFamily | "other",
	boolean | "ultrafast"
>;
export type CacheDiagnosticsMode = "off" | "status" | "status-and-log";
export const AUTO_REDEEM_RESET_MODES = ["off", "pi", "system"] as const;
export const REDEEM_BEFORE_EXPIRY_MINUTES = [60, 30, 15, 5] as const;
export type LunaCacheKeepaliveMinutes = 0 | 5 | 10 | 15;
export type LunaCacheKeepaliveIntervalMinutes = 2.5 | 4.5;
export type CacheKeepaliveIntervalMinutes = 25 | 55;
export type CompactionMethod = "pi" | "v2" | "both";
export const V2_USER_MESSAGE_RETENTION_OPTIONS = [8, 16, 32, 64] as const;
export type V2UserMessageRetention =
	(typeof V2_USER_MESSAGE_RETENTION_OPTIONS)[number];
export const LUNA_CACHE_KEEPALIVE_MINUTES_OPTIONS: readonly LunaCacheKeepaliveMinutes[] =
	[0, 5, 10, 15];

export interface ProviderConfig {
	scope: {
		modelOverrides: ModelScopeOverrides;
	};
	ui: { statusLine: boolean };
	compaction: {
		method: CompactionMethod;
		v2UserMessageRetention: V2UserMessageRetention;
	};
	openai: {
		fast: FastModeConfig;
		daybreak: boolean;
		intelligentPrewarming: boolean;
		verbosity: CodexVerbosity;
		verbosityScope: ResponsesVerbosityScope;
		lunaCacheKeepaliveMinutes: LunaCacheKeepaliveMinutes;
		lunaCacheKeepaliveIntervalMinutes: LunaCacheKeepaliveIntervalMinutes;
		cacheKeepalive: boolean;
		cacheKeepaliveIntervalMinutes: CacheKeepaliveIntervalMinutes;
		proxyResponsesLite: boolean;
		cacheDiagnostics: CacheDiagnosticsMode;
		autoRedeemResets: (typeof AUTO_REDEEM_RESET_MODES)[number];
		redeemBeforeExpiryMinutes: (typeof REDEEM_BEFORE_EXPIRY_MINUTES)[number];
	};
}

export const DEFAULT_PROVIDER_CONFIG: ProviderConfig = {
	scope: { modelOverrides: {} },
	ui: { statusLine: true },
	compaction: { method: "pi", v2UserMessageRetention: 64 },
	openai: {
		fast: { astra: false, sol: false, terra: false, luna: false, other: false },
		daybreak: false,
		intelligentPrewarming: false,
		verbosity: "low",
		verbosityScope: "automatic",
		lunaCacheKeepaliveMinutes: 0,
		lunaCacheKeepaliveIntervalMinutes: 2.5,
		cacheKeepalive: false,
		cacheKeepaliveIntervalMinutes: 25,
		proxyResponsesLite: false,
		cacheDiagnostics: "off",
		autoRedeemResets: "off",
		redeemBeforeExpiryMinutes: 15,
	},
};
