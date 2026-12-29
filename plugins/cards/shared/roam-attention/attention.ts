// Shared Layer 1 optional cross-plugin registry token for suppressing post-turn suggestions
// when an interactive UI surface (e.g. a Card) was drawn during the completed run.
import { plugin } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

type SuggestionRunRange = {
	readonly first: number;
	readonly last: number;
};

export type SuggestionSuppressor = (
	conversation: ConversationKey,
	run: SuggestionRunRange,
) => boolean;

export const SuggestionSuppressors = plugin("howaboua.suggestions").registry<
	SuggestionSuppressor,
	readonly SuggestionSuppressor[]
>("suppressors", { version: 1 });
