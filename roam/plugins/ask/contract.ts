import {
	admin,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	opt,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { askPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export { OTHER_OPTION_LABEL, HANDOFF_CHOICES } from "./shared/prompts.ts";

/** Session-local worker notice. Never include question or answer content. */
export type VoicePromptListener = (report: {
	readonly id: string;
	readonly active: boolean;
	readonly prompt: string;
}) => void | Promise<void>;

/** Optional receivers contribute a listener on the session worker. */
export const VoicePrompts = askPlugin.registry<
	VoicePromptListener,
	readonly VoicePromptListener[]
>("realtime-voice-prompt", { version: 1 });

export const CommandInstructions = askPlugin.entry<{
	commands: ("grill" | "fold")[];
}>("command-instructions");

/** Ask settings kind (`howaboua.ask.settings`). */
export const AskSettingsKind = askPlugin.thing("settings", {
	implements: AgentTools,
	version: 2,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enabled: bool(),
		grill: bool(),
		fold: bool(),
	},
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setConfig: method(
			obj({
				grill: opt(bool()),
				fold: opt(bool()),
			}),
			obj({
				grill: bool(),
				fold: bool(),
			}),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["enabled", "grill", "fold"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["enabled", "grill", "fold", "setEnabled", "setConfig"],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Ask", input: {} },
});

export type AskSettingsId = IdOf<typeof AskSettingsKind>;
export const AskSettingsId = str<AskSettingsId>();
