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
	"subdir-agents",
];

export const sharedSources = new Map();
for (const name of paired) {
	for (const host of ["pi/extensions", "roam/plugins"]) {
		const sources = new Map([["shared/" + name, ""]]);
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
for (const [extension, source] of [
	["google-interactions-provider-beta", "google-interactions"],
	["grok-tools", "grok-tools"],
	["reactions", "reactions"],
]) {
	sharedSources.set(
		"pi/extensions/" + extension,
		new Map([["shared/" + source, ""]]),
	);
}
sharedSources.set(
	"roam/plugins/google-interactions-provider-beta",
	new Map([["shared/google-interactions", ""]]),
);
sharedSources.set("mcp/comms/core", new Map([["shared/agent-comms-core", ""]]));
sharedSources.set(
	"pi/extensions/codex-wire",
	new Map([["shared/codex-audio", ""]]),
);

export function sharedTarget(dir) {
	return dir.startsWith("roam/plugins/") ? "shared" : "src/shared";
}
