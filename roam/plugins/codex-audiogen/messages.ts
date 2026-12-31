import { audiogenPlugin } from "./plugin.ts";

export const messages = audiogenPlugin.messages({
	en: {
		kindTitle: "Codex Audiogen",
		audio: "Audio",
		read: "Listen",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable Codex Audiogen tool",
		calling: "Running Audiogen",
		called: "Used Audiogen",
		generating: "Generating audio",
		generated: "Generated audio",
		extending: "Extending audio",
		extended: "Extended audio",
		exporting: "Exporting audio",
		exported: "Exported audio",
		openAudio: "Open audio",
		download: "Download WAV",
		failed: "Could not load this audio clip.",
		hasContinuation: "Continuation latents saved",
	},
});
