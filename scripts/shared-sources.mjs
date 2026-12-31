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

const pccToolPresenters = new Set([
	"agent-comms",
	"better-skills-tool",
	"browser",
	"chatgpt-sites",
	"codex-audiogen",
	"codex-imagegen",
	"codex-web-run",
	"github-watch",
	"google-interactions-provider-beta",
	"live-voice",
	"mcp",
	"subdir-agents",
]);

const recordingPlugins = new Set([
	"codex-audiogen",
	"codex-provider",
	"google-interactions-provider-beta",
	"live-voice",
]);

const mediaPlugins = new Set([
	"codex-audiogen",
	"browser",
	"codex-conversion",
	"google-interactions-provider-beta",
	"codex-imagegen",
	"grok-tools",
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
		if (host === "roam/plugins" && name === "agent-comms") {
			sources.set("shared/agent-comms-core", "agent-comms-core");
			sources.set("shared/roam-resident", "roam-resident");
		}
		if (["codex-provider", "codex-conversion"].includes(name)) {
			sources.set("shared/persistent", "persistent");
			if (host === "pi/extensions")
				sources.set("pi/shared/persistent-mode", "persistent-mode");
		}
		if (
			host === "roam/plugins" &&
			["codex-provider", "codex-conversion"].includes(name)
		) {
			sources.set("shared/roam-persistent", "roam-persistent");
			sources.set("shared/roam-waits", "roam-waits");
		}
		// These start from the settings already in effect where they are made.
		if (host === "roam/plugins" && !ownSettingsStart.has(name))
			sources.set("shared/roam-settings", "roam-settings");
		// PCC sees a command's output. Nested AGENTS.md only gets the cell's record.
		if (host === "roam/plugins" && name === "codex-conversion")
			sources.set("shared/subdir-agents", "subdir-agents");
		if (host === "roam/plugins" && name === "codex-provider")
			sources.set("shared/codex-audio", "codex-audio");
		if (host === "roam/plugins" && name === "live-voice") {
			sources.set("shared/codex-auth", "codex-auth");
			sources.set("shared/roam-floating", "roam-floating");
			sources.set("shared/roam-voice", "roam-voice");
		}
		if (host === "roam/plugins" && name === "ask")
			sources.set("shared/roam-voice", "roam-voice");
		if (host === "roam/plugins" && name === "github-watch") {
			sources.set("shared/roam-feed-actors", "roam-feed-actors");
			sources.set("shared/roam-routines", "roam-routines");
		}
		if (host === "roam/plugins" && ["better-skills-tool", "mcp"].includes(name))
			sources.set("shared/roam-skills", "roam-skills");
		if (host === "roam/plugins" && name === "better-skills-tool")
			sources.set("shared/roam-skill-readers", "roam-skill-readers");
		if (host === "roam/plugins" && ["reactions", "agent-comms"].includes(name))
			sources.set("shared/roam-answer-foot", "roam-answer-foot");
		if (
			host === "roam/plugins" &&
			(pccToolPresenters.has(name) ||
				name === "codex-conversion" ||
				name === "codex-provider")
		)
			sources.set("shared/roam-pcc", "roam-pcc");
		if (host === "roam/plugins" && recordingPlugins.has(name))
			sources.set("shared/roam-recordings", "roam-recordings");
		if (host === "roam/plugins" && name === "browser")
			sources.set("shared/codex-audiogen", "audio");
		if (host === "roam/plugins" && mediaPlugins.has(name))
			sources.set("shared/roam-media", "roam-media");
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
		if (host === "roam/plugins" && name === "suggestions")
			sources.set("shared/roam-attention", "roam-attention");
		if (host === "roam/plugins" && ["browser", "chatgpt-sites"].includes(name))
			sources.set("shared/roam-guardian-policy", "roam-guardian-policy");
		sharedSources.set(host + "/" + name, sources);
	}
}
sharedSources.set(
	"pi/extensions/codex-guardian",
	new Map([["shared/guardian", ""]]),
);
sharedSources.set(
	"roam/plugins/guardian",
	new Map([
		["shared/guardian", ""],
		["shared/roam-guardian-policy", "roam-guardian-policy"],
		["shared/roam-pcc", "roam-pcc"],
	]),
);
sharedSources.set(
	"roam/plugins/cards",
	new Map([
		["shared/roam-cards", "roam-cards"],
		["shared/roam-attention", "roam-attention"],
		["shared/roam-pcc", "roam-pcc"],
	]),
);
sharedSources.set(
	"roam/plugins/streaming-toolkit",
	new Map([["shared/roam-floating", "roam-floating"]]),
);
sharedSources.set(
	"roam/plugins/bots",
	new Map([
		["shared/roam-home", "roam-home"],
		["shared/roam-waits", "roam-waits"],
		["shared/roam-floating", "roam-floating"],
		["shared/roam-readers", "roam-readers"],
		["shared/roam-voice", "roam-voice"],
		["shared/roam-feed-actors", "roam-feed-actors"],
		["shared/roam-resident", "roam-resident"],
		["shared/roam-chat-participation", "roam-chat-participation"],
		["shared/roam-media", "roam-media"],
	]),
);
sharedSources.set(
	"roam/plugins/disca",
	new Map([
		["shared/roam-home", "roam-home"],
		["shared/roam-waits", "roam-waits"],
		["shared/roam-media", "roam-media"],
		["shared/agent-comms-core", "agent-comms-core"],
		["shared/roam-voice", "roam-voice"],
		["shared/roam-feed-actors", "roam-feed-actors"],
		["shared/roam-resident", "roam-resident"],
		["shared/roam-guardian-policy", "roam-guardian-policy"],
		["shared/roam-pcc", "roam-pcc"],
		["shared/roam-skill-readers", "roam-skill-readers"],
	]),
);
sharedSources.set(
	"roam/plugins/feed",
	new Map([
		["shared/roam-home", "roam-home"],
		["shared/roam-waits", "roam-waits"],
		["shared/roam-media", "roam-media"],
		["shared/roam-feed-actors", "roam-feed-actors"],
		["shared/roam-cards", "roam-cards"],
		["shared/roam-voice", "roam-voice"],
	]),
);
sharedSources.set(
	"roam/plugins/routines",
	new Map([
		["shared/roam-home", "roam-home"],
		["shared/roam-waits", "roam-waits"],
		["shared/roam-feed-actors", "roam-feed-actors"],
		["shared/roam-routines", "roam-routines"],
	]),
);
// The plugin runs Agent Bridge's own service for people without Agent Bridge.
const bridge = "apps/agent-bridge/";
sharedSources.set(
	"roam/plugins/guests",
	new Map([
		["shared/roam-home", "roam-home"],
		["shared/roam-waits", "roam-waits"],
		...["mcp", "relay", "roam", "shared/connectors"].map((folder) => [
			bridge + folder,
			"agent-bridge/" + folder,
		]),
		["shared/roam-readers", "roam-readers"],
		["shared/roam-feed-actors", "roam-feed-actors"],
		["shared/roam-resident", "roam-resident"],
		["shared/roam-chat-participation", "roam-chat-participation"],
	]),
);
const guestService = new Set([
	"",
	"actors.ts",
	"bridge.ts",
	"listen.ts",
	"pages.ts",
	"post.ts",
	"readers.module.css",
	"readers.tsx",
	"resident.ts",
	"text.ts",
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

// Their settings fold into one row. UI Tweaks gives it its name.
for (const name of [
	"bots",
	"codex-provider",
	"guardian",
	"live-voice",
	"mcp",
	"reactions",
	"suggestions",
	"ui-tweaks",
]) {
	const plugin = "roam/plugins/" + name;
	sharedSources.set(
		plugin,
		new Map([
			...(sharedSources.get(plugin) ?? []),
			["shared/roam-settings-group", "roam-settings-group"],
		]),
	);
}

for (const name of ["ui-tweaks", "feed", "profile"]) {
	const plugin = "roam/plugins/" + name;
	sharedSources.set(
		plugin,
		new Map([
			...(sharedSources.get(plugin) ?? []),
			["shared/roam-person-picture", "roam-person-picture"],
		]),
	);
}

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

const pccFilesByWorkspace = new Map([
	[
		"roam/plugins/codex-conversion",
		new Set(["tool-presentation.ts", "shell-check.ts", "inline-audio.ts"]),
	],
	["roam/plugins/codex-provider", new Set(["inline-audio.ts"])],
	["roam/plugins/guardian", new Set(["shell-check.ts"])],
]);
const defaultPccFiles = new Set(["tool-presentation.ts"]);

const voiceFilesByWorkspace = new Map([
	[
		"roam/plugins/live-voice",
		new Set(["personas.ts", "ring.ts", "prompts.ts", "dictation.ts"]),
	],
	["roam/plugins/bots", new Set(["personas.ts", "ring.ts"])],
	["roam/plugins/disca", new Set(["personas.ts"])],
	["roam/plugins/feed", new Set(["ring.ts", "dictation.ts"])],
	["roam/plugins/ask", new Set(["prompts.ts"])],
]);

const bridgeOnlyWorkspaces = new Set([
	"roam/plugins/github-watch",
	"roam/plugins/routines",
]);

const audioReaderWorkspaces = new Set([
	"roam/plugins/browser",
	"roam/plugins/disca",
	"roam/plugins/feed",
]);

const residentFilesByWorkspace = new Map([
	["roam/plugins/agent-comms", new Set(["memory.ts"])],
	[
		"roam/plugins/disca",
		new Set([
			"resident.ts",
			"memory.ts",
			"skills.ts",
			"profile.ts",
			"pages.ts",
			"page-contract.ts",
		]),
	],
	[
		"roam/plugins/bots",
		new Set([
			"resident.ts",
			"skills.ts",
			"profile.ts",
			"pages.ts",
			"page-contract.ts",
		]),
	],
	["roam/plugins/guests", new Set(["resident.ts"])],
]);

export function stageSharedPath(workspace, path, source = "") {
	if (path === "") return true;
	if (source === "shared/codex-auth" && path === "version.ts") {
		const sources = sharedSources.get(workspace);
		return (
			sources.has("shared/codex-provider") || sources.has("shared/codex-http")
		);
	}
	if (source === "shared/roam-pcc") {
		return (pccFilesByWorkspace.get(workspace) ?? defaultPccFiles).has(path);
	}
	if (source === "shared/roam-voice") {
		const allowed = voiceFilesByWorkspace.get(workspace);
		return allowed ? allowed.has(path) : true;
	}
	if (source === "shared/roam-resident") {
		const allowed = residentFilesByWorkspace.get(workspace);
		return allowed ? allowed.has(path) : true;
	}
	if (
		source === "shared/roam-feed-actors" &&
		bridgeOnlyWorkspaces.has(workspace)
	) {
		return path === "bridge.ts";
	}
	if (source === "shared/roam-media") {
		if (workspace === "roam/plugins/codex-audiogen")
			return path === "audio-kind.ts";
		if (path === "audio-kind.ts" || path === "audio.ts")
			return audioReaderWorkspaces.has(workspace);
		if (path === "image-viewer.tsx")
			return (
				workspace === "roam/plugins/grok-tools" ||
				workspace === "roam/plugins/codex-imagegen"
			);
	}
	if (
		workspace === "roam/plugins/browser" &&
		source === "shared/codex-audiogen"
	)
		return path === "wav.ts";
	// ChatGPT Sites stages guides to native `docs/` and bundled `shared/docs.json` in sync-shared.mjs.
	if (
		workspace === "roam/plugins/chatgpt-sites" &&
		source === "shared/chatgpt-sites" &&
		(path === "docs" || path.startsWith("docs/"))
	) {
		return false;
	}
	// Roam ships the Codex transport as one bundle, built from this source.
	if (workspace === "roam/plugins/codex-provider") return path !== "transport";
	if (source === "shared/roam-home" || source === "shared/roam-waits")
		return true;
	if (workspace === "roam/plugins/guests") return guestService.has(path);
	// Roam doesn’t offer MCP servers’ prompts yet.
	if (workspace === "roam/plugins/mcp") return path !== "prompts.ts";
	return workspace !== "roam/plugins/live-voice" || !terminalVoice.has(path);
}
