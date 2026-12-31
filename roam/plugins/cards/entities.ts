import type { SentMention } from "@earendil-works/pi-roam/v1/harness";
import type { EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";

/** A position in this conversation, never a subject supplied by the agent. */
export type CardEntity = {
	entry: NonNullable<EntriesQuery["minEntry"]>;
	index: number;
};
export const MAX_REFS = 8;

export function available(mention: SentMention) {
	return (
		mention.subject !== null &&
		(mention.outcome === "expanded" || mention.outcome === "cut")
	);
}
