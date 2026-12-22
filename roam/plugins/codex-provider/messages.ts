// Texts people read in howaboua.openai-responses (Howaboua Codex).

import { quotaEnglish } from "./quota/contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

export const messages = openaiResponsesPlugin.messages({
	en: {
		...quotaEnglish,
		dashboard: "Codex dashboard",
		logTitle: "Codex log",
		persistent: "Persistent",
		persistentOn: "Persistent mode on",
		persistentOff: "Persistent mode off",
		persistentStarted: (deadline: string) =>
			"Persistent mode on · Deadline " + deadline,
		persistentDeadline: (deadline: string) =>
			"Persistent deadline · " + deadline,
		persistentTime: (time: string) => "Persistent · " + time + " UTC",
		persistentPaused: "Persistent paused",
		persistentFailed:
			"Could not change Persistent mode. Stop the turn and select GPT-6.3 Astra on Codex.",
		manageUsage: "Manage quota and resets",
		diagnostics: "Codex diagnostics",
		downloadDiagnostics: "Download Codex diagnostics",
		status: "Status",
		statusLog: "Status + log",
		kindTitle: "Howaboua Codex",
		modelSettingsTitle: "Codex model settings",
		general: "General",
		account: "Codex account",
		chooseAccount: "Choose an account",
		usage: "Usage",
		diagnosticsTab: "Diagnostics",
		diagnosticsLocation:
			"Open Codex log in the session to inspect cache hits and transport details or download the log.",
		diagnosticsUnavailable:
			"You need permission to edit this provider to view diagnostics settings.",
		usageRequirements:
			"To check usage or manage resets, open a signed-in Codex subscription where you have permission to manage usage.",
		modelsReadOnly:
			"These model settings are read-only here. Edit them in the workspace that owns them.",
		addModel: "Add model",
		addModelLine:
			"Choose models from any of your existing providers. Each choice turns on Codex features for that model and provider only.",
		modelEligibility:
			"Only OpenAI Responses requests use these settings. Codex subscriptions are unaffected.",
		noModels: "No models are available to agents here.",
		modelsUnavailable: "Cannot list models for this workspace.",
		allModelsAdded: "All available models have been added.",
		modelFeatures: "Codex features (this model)",
		removeModel: "Remove (provider default)",
		customRuleOn: "On",
		customRuleOff: "Off",
		customRuleLine:
			"Off disables Codex features even in Howaboua Direct mode. Remove restores the provider default.",
		sharedSettings: "Settings for enabled models",
		customLite: "Responses Lite (custom routes)",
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
		mode: "Mode",
		modeCodex: "Codex (ChatGPT subscription)",
		modeDirect: "Direct OpenAI Responses",
		subagentHeaders: "Codex subagent headers",
		subagentHeadersLine:
			"Tell OpenAI which subagents belong to the same conversation, so they can reuse its cached context.",
		openaiControls: "OpenAI controls",
		daybreak: "Daybreak",
		daybreakLine:
			"Use Daybreak without changing models. Requests stop if your Codex account cannot confirm access for the selected model.",
		verbosity: "Verbosity",
		verbosityLine: "How detailed answers are. Reasoning effort stays the same.",
		verbosityLow: "Low",
		verbosityMedium: "Medium",
		verbosityHigh: "High",
		verbosityScope: "Verbosity outside Codex",
		verbosityScopeLine: "Choose which Direct models use this verbosity.",
		scopeAutomatic: "Automatic",
		scopeAll: "All Responses models",
		scopeSelected: "Codex features only",
		codexFeatures: "Codex features in Direct mode",
		codexFeaturesLine:
			"Use Fast mode and other Codex features with your OpenAI API key.",
		proxyResponsesLite: "Responses Lite (Direct routes)",
		proxyResponsesLiteLine:
			"Use the lighter Codex request format with GPT-6 and GPT-5.6 models that support it. Requires Codex features in Direct mode.",
		compaction: "Compaction",
		compactionMethod: "Method",
		compactionMethodLine:
			"Roam summary is readable. Codex V2 is encrypted and remembers more, but only Codex can read it. Both keeps a readable summary too, at extra cost.",
		compactionPi: "Roam summary",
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
	},
});
