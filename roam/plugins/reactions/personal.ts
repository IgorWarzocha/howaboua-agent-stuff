import { arr, nullable } from "@earendil-works/pi-roam/v1";
import { ReactionDefinition, readReactions } from "./contract.ts";
import { reactionsPlugin } from "./plugin.ts";
import type { Reaction } from "./shared/settings.ts";

// null follows the chat (including any existing picker layout); [] hides every choice.
export const PersonalReactions = reactionsPlugin.preference<Reaction[] | null>(
	"personal",
	{ version: 1, schema: nullable(arr(ReactionDefinition)), default: null },
);

// A selection must outlive edits and stay private to the sender. Brackets cannot
// occur in configured IDs. The key captures only what the agent will receive.
export function selectionKey({ icon, label, startTurn }: Reaction) {
	return JSON.stringify([
		{ id: "personal", icon, label, ...(startTurn && { startTurn }) },
	]);
}

export function selectedDefinition(key: string) {
	if (!key.startsWith("[")) return;
	try {
		const [item] = readReactions(key);
		if (item && selectionKey(item) === key) return { ...item, id: key };
	} catch {
		// The worker receives untrusted strings. Invalid selections are refused.
	}
	return;
}

export function available(item: Reaction, catalogue: Reaction[]) {
	return (
		!item.startTurn ||
		catalogue.some(
			(entry) =>
				entry.startTurn &&
				entry.icon === item.icon &&
				entry.label === item.label,
		)
	);
}
