// Texts people read in howaboua.openai-responses (Howaboua Codex).

import { quotaEnglish } from "./quota/contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

export const messages = openaiResponsesPlugin.messages({
	en: {
		...quotaEnglish,
		dashboard: "Codex dashboard",
		dashboardSelectModel:
			"Select a Howaboua Codex model in this conversation to see its dashboard.",
		dashboardReasoning: (level: string) => level + " reasoning",
		dashboardModeDirect: "API",
		dashboardModeCodex: "Codex",
		dashboardLinked: "Linked",
		dashboardConnected: "Connected",
		dashboardServiceTier: "Service tier",
		dashboardTierDefault: "Default",
		dashboardOn: "On",
		dashboardOff: "Off",
		dashboardQuotaAccessRequired: "Quota access required.",
		dashboardProviderSettings: "Provider settings",
		dashboardSubscription: "Subscription",
		dashboardRefreshing: "Refreshing…",
		dashboardRefreshLimits: "Refresh limits",
		dashboardUpdated: (time: string) => "Updated " + time,
		dashboardUpdatedStale: (time: string) => "Stale · Updated " + time,
		dashboardMinutes: (minutes: number) => minutes + " min",
		dashboardPercentLeft: (left: number) => left + "% left",
		dashboardRemainingLabel: (label: string) => label + " remaining",
		dashboardResetDue: "Reset due · refresh limits",
		dashboardResetsAt: (when: string) => "Resets " + when,
		dashboardAvailable: "Available",
		dashboardAutoRedeem: "Auto-redeem",
		dashboardBeforeExpiry: (minutes: string) => minutes + " min before expiry",
		dashboardDeadlineExpired: (date: string, time: string) =>
			date + " " + time + " · expired",
		dashboardDeadlineIn: (date: string, time: string, minutes: number) =>
			date + " " + time + " · in " + minutes + " min",
		logTitle: "Codex log",
		manageUsage: "Manage quota and resets",
		diagnostics: "Codex diagnostics",
		downloadDiagnostics: "Download Codex diagnostics",
		status: "Status",
		statusLog: "Status + log",
		kindTitle: "Howaboua Codex",
		modelSettingsTitle: "Codex for other providers",
		settings: "Settings",
		troubleshooting: "Troubleshooting",
		usage: "Usage",
		diagnosticsLocation:
			"Open Codex log in the session to inspect cache hits and transport details or download the log.",
		modelsReadOnly:
			"These model settings are read-only here. Edit them in the workspace that owns them.",
		addModel: "Add model",
		addModelLine:
			"Choose models from any of your existing providers. Each choice turns on Codex features for that model and provider only.",
		modelEligibility:
			"For OpenAI models from your other providers, such as your own proxy. Your ChatGPT and API accounts have their own settings.",
		noModels: "No models are available to agents here.",
		modelsUnavailable: "Cannot list models for this workspace.",
		allModelsAdded: "All available models have been added.",
		modelFeatures: "Codex features (this model)",
		removeModel: "Remove (provider default)",
		customRuleOn: "On",
		customRuleOff: "Off",
		customRuleLine:
			"Off disables Codex features even on a Howaboua API provider. Remove restores the provider default.",
		sharedSettings: "Settings for enabled models",
		customLite: "Responses Lite",
		customLiteLine:
			"Use the lighter request format for supported models with Codex features on. Enable only if your proxy supports it.",
		tickRead: "Read",
		tickUse: "Use",
		tickManage: "Manage",
		tickEdit: "Edit",
		oauthLabel: "Sign in with ChatGPT",
		apiKeyLabel: "OpenAI API key",
		finishSignIn: "Finish signing in first.",
		signInSource: "Sign-in",
		chooseSignIn: "Choose a sign-in",
		separateSignIn: "Sign in separately",
		manageSignIn: "Manage this sign-in on the linked provider.",
		restoreSignIn:
			"Check access and sign in with ChatGPT on the linked provider.",
		missingSignIn: "Provider unavailable",
		linkedAccess:
			"Sessions need access to both providers. Manage the sign-in on the original provider.",
		signInAgainAction: "Sign in again",
		models: "Models",
		latestModelsOnly: "Latest models only",
		latestModelsOnlyLine:
			"Hides older versions from the model picker and from agents. Chats still on one need a new model.",
		mode: "Mode",
		modeCodex: "Codex (ChatGPT subscription)",
		modeDirect: "OpenAI API",
		subagentHeaders: "Codex subagent headers",
		subagentHeadersLine:
			"Tell OpenAI which subagents belong to the same conversation, so they can reuse its cached context.",
		openaiControls: "OpenAI controls",
		daybreak: "Daybreak",
		daybreakLine:
			"Automatic uses the account default. On requires confirmed Daybreak access. Off requests Standard when available.",
		verbosity: "Verbosity",
		verbosityLine: "How detailed answers are. Reasoning effort stays the same.",
		verbosityLow: "Low",
		verbosityMedium: "Medium",
		verbosityHigh: "High",
		verbosityScope: "Verbosity outside Codex",
		verbosityScopeLine: "Choose which API models use this verbosity.",
		scopeAutomatic: "Automatic",
		scopeAll: "All Responses models",
		scopeSelected: "Codex features only",
		codexFeatures: "Codex features with the API",
		codexFeaturesLine:
			"Use Fast mode and other Codex features with your OpenAI API key.",
		proxyResponsesLite: "Responses Lite",
		proxyResponsesLiteLine:
			"Use the lighter Codex request format with GPT-6 and GPT-5.6 models that support it. Needs Codex features with the API.",
		compaction: "Compaction",
		compactionMethod: "Method",
		compactionMethodLine:
			"A summary is readable. Codex V2 is encrypted and remembers more, but only Codex can read it. Both keeps a readable summary too, at extra cost.",
		compactionPi: "Summary",
		compactionV2: "Codex V2",
		compactionBoth: "Both",
		compactionKeep: "Kept user messages",
		compactionKeepLine:
			"How many tokens of your older messages to keep word for word.",
		keepalive: "Keep the cache warm",
		keepaliveStandard: "Astra, Sol and Terra",
		keepaliveStandardLine:
			"Send a small request while you’re away so your next message is faster and cheaper. Uses quota. Stops after 240 minutes.",
		keepaliveEvery: (minutes: string) => "Every " + minutes + " min",
		keepaliveLuna: "Luna",
		keepaliveLunaLine: "How long to keep it warm after a reply. Uses quota.",
		keepaliveFor: (minutes: string) => "For " + minutes + " min",
		keepaliveLunaInterval: "Luna request interval",
		fastMode: "Fast mode",
		fastPolicy: "Codex Fast mode overrides",
		fastPolicyLine:
			"Session choices take precedence. Use /fast default to return to these settings. Faster tiers use more quota.",
		fastHidden: "Use account defaults unless the session overrides them.",
		fastDefault: "Account default",
		fastNoAccount:
			"Add a Howaboua Codex subscription to choose Fast mode here.",
		fastRemove: (account: string, family: string) =>
			"Remove rule for account " + account + " · " + family,
		fastCommandHint:
			"Fast mode for this session: on, off, ultrafast or default",
		fastCommandUsage:
			"Use /fast, /fast on, /fast off, /fast ultrafast or /fast default.",
		fastPriorityOn: "Fast mode on",
		fastUltrafastOn: "Ultrafast on",
		fastUnavailable: "Couldn’t change Fast mode for this session.",
		fastModeOff: "Fast mode off",
		fastOff: "Off",
		fastPriority: "Priority",
		fastUltrafast: "Ultrafast",
		fastAstra: "Astra",
		fastAstraLine:
			"GPT-6.3 Astra has no Ultrafast tier. It uses Priority instead.",
		fastSol: "Sol",
		fastTerra: "Terra",
		fastLuna: "Luna",
		fastOther: "Other models",
		signedIn: "Signed in",
		signInAgain: "Sign in required",
		personRequired: "A person must sign in to Howaboua Codex.",
		shareWarning:
			"People and agents in this place share the connected ChatGPT subscription or OpenAI API billing and quota.",
	},
});
