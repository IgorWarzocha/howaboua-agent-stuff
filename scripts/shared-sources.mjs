// Repository-relative POSIX paths, shared by staging, change detection and Knip.
const paired = [
	"agent-comms",
	"ask",
	"better-skills-tool",
	"browser",
	"chatgpt-sites",
	"codex-conversion",
	"codex-imagegen",
	"codex-provider",
	"codex-web-run",
	"github-watch",
	"google-interactions-provider-beta",
	"grok-tools",
	"reactions",
	"subdir-agents",
];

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
				"codex-provider",
				"codex-imagegen",
				"codex-web-run",
			].includes(name)
		)
			sources.set("shared/codex-auth", "codex-auth");
		if (["codex-imagegen", "codex-web-run"].includes(name)) {
			sources.set("shared/codex-http", "codex-http");
			if (host === "pi/extensions")
				sources.set("pi/shared/codex-runtime", "codex-runtime");
		}
		if (host === "roam/plugins" && name === "agent-comms")
			sources.set("shared/agent-comms-core", "agent-comms-core");
		if (host === "roam/plugins" && name === "codex-provider")
			sources.set("shared/codex-audio", "codex-audio");
		sharedSources.set(host + "/" + name, sources);
	}
}
sharedSources.set("mcp/comms/core", new Map([["shared/agent-comms-core", ""]]));
sharedSources.set(
	"pi/extensions/codex-wire",
	new Map([["shared/codex-audio", ""]]),
);
sharedSources.set(
	"pi/extensions/live-voice",
	new Map([["shared/live-voice", ""]]),
);

export function sharedTarget(dir) {
	// Live Voice's src/shared contains authored Pi adapters, never staging output.
	if (dir === "pi/extensions/live-voice") return "src/voice-core";
	return dir.startsWith("roam/plugins/") ? "shared" : "src/shared";
}
