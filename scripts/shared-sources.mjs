// Repository-relative POSIX paths, shared by staging, change detection and Knip.
const paired = [
	"agent-comms",
	"ask",
	"better-skills-tool",
	"browser",
	"chatgpt-sites",
	"codex-audiogen",
	"codex-conversion",
	"codex-imagegen",
	"codex-provider",
	"codex-web-run",
	"github-watch",
	"google-interactions-provider-beta",
	"grok-tools",
	"live-voice",
	"mcp",
	"reactions",
	"subdir-agents",
	"suggestions",
];

const ownSettingsStart = new Set([
	"agent-comms",
	"codex-provider",
	"google-interactions-provider-beta",
	"grok-tools",
	"mcp",
]);

/** PCC files a Roam plugin can ask for by argument, for registries they both use. */
export const pccContracts = new Map([
	["pcc-tools", "tool-presentation.ts"],
	["pcc-shell", "shell-check.ts"],
]);

export const sharedSources = new Map();
for (const name of paired) {
	for (const host of ["pi/extensions", "roam/plugins"]) {
		const source =
			name === "google-interactions-provider-beta"
				? "google-interactions"
				: name;
		const sources = new Map([["shared/" + source, ""]]);
		if (
			[
				"chatgpt-sites",
				"codex-audiogen",
				"codex-provider",
				"codex-imagegen",
				"codex-web-run",
			].includes(name)
		)
			sources.set("shared/codex-auth", "codex-auth");
		if (name === "codex-audiogen")
			sources.set("shared/codex-audio", "codex-audio");
		if (["codex-imagegen", "codex-web-run"].includes(name)) {
			sources.set("shared/codex-http", "codex-http");
			if (host === "pi/extensions")
				sources.set("pi/shared/codex-runtime", "codex-runtime");
		}
		if (host === "roam/plugins" && name === "agent-comms")
			sources.set("shared/agent-comms-core", "agent-comms-core");
		if (["codex-provider", "codex-conversion"].includes(name)) {
			sources.set("shared/persistent", "persistent");
			if (host === "pi/extensions")
				sources.set("pi/shared/persistent-mode", "persistent-mode");
		}
		if (
			host === "roam/plugins" &&
			["codex-provider", "codex-conversion"].includes(name)
		)
			sources.set("shared/roam-persistent", "roam-persistent");
		// These start from the settings already in effect where they are made.
		if (host === "roam/plugins" && !ownSettingsStart.has(name))
			sources.set("shared/roam-settings", "roam-settings");
		if (host === "roam/plugins" && name === "codex-provider")
			sources.set("shared/codex-audio", "codex-audio");
		if (host === "roam/plugins" && name === "live-voice") {
			sources.set("shared/codex-auth", "codex-auth");
			sources.set("shared/roam-floating", "roam-floating");
		}
		if (
			host === "pi/extensions" &&
			["agent-comms", "codex-conversion", "codex-provider"].includes(name)
		)
			sources.set("pi/shared/recommended", "recommended");
		if (
			host === "roam/plugins" &&
			["agent-comms", "codex-conversion", "codex-provider"].includes(name)
		)
			sources.set("shared/roam-recommended", "roam-recommended");
		if (
			host === "pi/extensions" &&
			["agent-comms", "better-skills-tool", "subdir-agents"].includes(name)
		)
			sources.set("pi/shared/only-copy", "only-copy");
		sharedSources.set(host + "/" + name, sources);
	}
}
for (const dir of ["pi/extensions/codex-guardian", "roam/plugins/guardian"])
	sharedSources.set(dir, new Map([["shared/guardian", ""]]));
sharedSources.set(
	"roam/plugins/bots",
	new Map([
		["shared/roam-floating", "roam-floating"],
		["shared/roam-readers", "roam-readers"],
	]),
);
sharedSources.set(
	"roam/plugins/disca",
	new Map([["shared/agent-comms-core", "agent-comms-core"]]),
);
// The plugin runs Agent Bridge's own service for people without Agent Bridge.
const bridge = "apps/agent-bridge/";
sharedSources.set(
	"roam/plugins/guests",
	new Map([
		...["mcp", "relay", "roam", "shared/connectors"].map((folder) => [
			bridge + folder,
			"agent-bridge/" + folder,
		]),
		["shared/roam-readers", "roam-readers"],
	]),
);
const guestService = new Set([
	"",
	"readers.module.css",
	"readers.tsx",
	"addresses.ts",
	"catalog.ts",
	"delivery.ts",
	"door.ts",
	"grokbot-webhook.ts",
	"grokbot.ts",
	"http.ts",
	"inbox.ts",
	"loopback.ts",
	"mcp.ts",
	"protocol.ts",
	"schema.ts",
	"seats.ts",
	"settings.ts",
	"tools.ts",
	"wakes.ts",
	"webhooks.ts",
]);

sharedSources.set("mcp/comms/core", new Map([["shared/agent-comms-core", ""]]));
sharedSources.set(
	"pi/extensions/codex-wire",
	new Map([["shared/codex-audio", ""]]),
);

export function sharedTarget(dir) {
	// Live Voice's src/shared contains authored Pi adapters, never staging output.
	if (dir === "pi/extensions/live-voice") return "src/voice-core";
	return dir.startsWith("roam/plugins/") ? "shared" : "src/shared";
}

// Roam owns browser media directly. The terminal’s LAN relay, audio playback,
// device helpers and cross-host transfers are not part of its plugin.
const terminalVoice = new Set([
	"browser/microphone-buffer-worklet.ts",
	"browser/playback-drain.ts",
	"microphone-level.ts",
	"native-audio.ts",
	"openai/handoff-wire.ts",
	"openai/helper-protocol.ts",
	"openai/playback-settlement.ts",
	"pcm-handoff",
]);

export function stageSharedPath(workspace, path) {
	// Roam ships the Codex transport as one bundle, built from this source.
	if (workspace === "roam/plugins/codex-provider") return path !== "transport";
	if (workspace === "roam/plugins/guests") return guestService.has(path);
	// Roam doesn’t offer MCP servers’ prompts yet.
	if (workspace === "roam/plugins/mcp") return path !== "prompts.ts";
	return workspace !== "roam/plugins/live-voice" || !terminalVoice.has(path);
}
