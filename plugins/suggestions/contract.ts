import {
	bool,
	editor,
	method,
	nul,
	nullable,
	obj,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { suggestionsPlugin } from "./plugin.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

/** The model that writes suggestions, null for the conversation's own. */
export const SuggestionModel = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>() }),
);
export type SuggestionModel = Static<typeof SuggestionModel>;

export const Instructions = str({ max: 8000 });

export const SuggestionsKind = suggestionsPlugin.thing("settings", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		enabled: bool(),
		model: SuggestionModel,
		instructions: Instructions,
	},
	methods: {
		setEnabled: method(obj({ enabled: bool() }), nul()),
		setModel: method(obj({ model: SuggestionModel }), nul()),
		setInstructions: method(obj({ instructions: Instructions }), nul()),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["enabled", "model", "instructions"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"enabled",
				"model",
				"instructions",
				"setEnabled",
				"setModel",
				"setInstructions",
			],
			atLeast: editor,
		},
	},
	input: obj({
		enabled: opt(bool()),
		instructions: opt(Instructions),
	}),
	seed: { name: "Suggestions", input: {} },
});

/** The draft for a conversation, `""` while there is none. Written only while somebody has the conversation open. */
export const SuggestionSession = suggestionsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { draft: str() },
	ticks: { send: { gives: ["draft"] } },
});
