// Texts people read in howaboua.openai-responses (Howaboua Codex).

import { openaiResponsesPlugin } from "./plugin.ts";

export const messages = openaiResponsesPlugin.messages({
	en: {
		kindTitle: "Howaboua Codex",
		tickRead: "Read",
		tickUse: "Use",
		tickManage: "Manage",
		tickEdit: "Edit",
		oauthLabel: "OpenAI (ChatGPT Plus/Pro)",
		apiKeyLabel: "OpenAI API key",
		finishSignIn: "Finish signing in first.",
		signInAgainAction: "Sign in again",
		models: "Models",
		mode: "Mode",
		modeCodex: "Codex (subscription / WebSocket)",
		modeDirect: "Direct OpenAI Responses",
		subagentHeaders: "Codex subagent headers",
		subagentHeadersLine:
			"Send subagent relationship and cache affinity headers while preserving session identity.",
		openaiControls: "OpenAI controls",
		verbosity: "Verbosity",
		verbosityLine:
			"Preferred answer detail sent without changing reasoning effort.",
		verbosityLow: "Low",
		verbosityMedium: "Medium",
		verbosityHigh: "High",
		verbosityScope: "Verbosity outside Codex",
		verbosityScopeLine:
			"Choose which Direct OpenAI Responses models receive the verbosity override.",
		scopeAutomatic: "Automatic",
		scopeAll: "All Responses models",
		scopeSelected: "Codex features only",
		codexFeatures: "Codex features in Direct mode",
		codexFeaturesLine:
			"Apply Codex routing headers, fast mode tiers, and relationship metadata on Direct routes.",
		proxyResponsesLite: "Responses Lite (Direct routes)",
		proxyResponsesLiteLine:
			"Use Codex Responses Lite request framing on supported GPT-6 and GPT-5.6 Direct routes when Codex features are enabled.",
		fastMode: "Fast mode",
		fastOff: "Off",
		fastPriority: "Priority",
		fastUltrafast: "Ultrafast",
		fastAstra: "Astra",
		fastAstraLine: "GPT-6.3 Astra maps Ultrafast to Priority processing.",
		fastSol: "Sol",
		fastTerra: "Terra",
		fastLuna: "Luna",
		fastOther: "Other models",
		signedIn: "Signed in",
		signInAgain: "Sign in required",
		personRequired: "A person must sign in to Howaboua Codex.",
	},
});
