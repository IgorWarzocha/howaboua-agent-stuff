import {
	bool,
	editor,
	method,
	nul,
	nullable,
	obj,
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

/** The model that writes suggestions, null for the conversation's own. */
export const SuggestionModel = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>() }),
);
export type SuggestionModel = Static<typeof SuggestionModel>;

export const Instructions = str({ max: 8000 });
export const DEFAULT_INSTRUCTIONS = `Advance the user's goal with a productive next step.
Do not echo the conversation or repeat requests, suggestions or completed work.
Avoid routine requests for commit hashes, summaries or more verification unless they unblock progress.
Use placeholders for missing details.`;

export const SuggestionsKind = suggestionsPlugin.thing("settings", {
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
	input: obj({}),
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
