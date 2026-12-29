import { inputMentions } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId, Tx } from "@earendil-works/pi-roam/v1/worker";
import { available, type CardEntity, MAX_REFS } from "../entities.ts";

async function recentEntities(tx: Tx, conversationId: ConversationId) {
	const found = new Map<
		string,
		{ ref: CardEntity; type: string; label: string }
	>();
	const page = await tx.scanEntries({ conversationId }, 32);
	for (const entry of page.items) {
		for (const [index, mention] of inputMentions(entry).entries()) {
			if (!available(mention)) continue;
			found.set(["ref", entry.id, index].join(":"), {
				ref: { entry: entry.id, index },
				type: mention.type,
				label: mention.label,
			});
			if (found.size === 20) return found;
		}
		if (entry.head) break;
	}
	return found;
}

export async function entityGuide(tx: Tx, conversationId: ConversationId) {
	const recent = await recentEntities(tx, conversationId);
	if (!recent.size) return "No recent mentions available.";
	return [
		"Recent mentions (alias, type, label):",
		...Array.from(recent, ([alias, { type, label }]) =>
			JSON.stringify([alias, type, label]),
		),
	].join("\n");
}

export async function bindEntities(
	tx: Tx,
	conversationId: ConversationId,
	refs: readonly string[],
): Promise<CardEntity[]> {
	if (refs.length > MAX_REFS || new Set(refs).size !== refs.length)
		throw new Error("Not shown. Choose up to eight distinct mentions.");
	const recent = await recentEntities(tx, conversationId);
	return refs.map((alias) => {
		const item = recent.get(alias);
		if (!item)
			throw new Error(
				'Not shown. Refresh mention aliases with {parts:["Entity"]}.',
			);
		return item.ref;
	});
}
