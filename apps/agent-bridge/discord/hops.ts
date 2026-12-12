import type { TrackedMessage } from "./types.ts";

interface ForwardInput {
	authorId: string;
	authorIsBot: boolean;
	isWebhook: boolean;
	bridgeUserId: string;
	allowlist: ReadonlySet<string>;
	parent: TrackedMessage | null;
	triggerMessageId: string;
	maxHops: number;
}

export function decideForward(input: ForwardInput) {
	const { authorId, bridgeUserId, parent, triggerMessageId } = input;
	const stopped = { forward: false, hop: 0, rootId: triggerMessageId };
	if (authorId === bridgeUserId) return { ...stopped, reason: "bridge" };
	if (input.authorIsBot || input.isWebhook) {
		if (!input.allowlist.has(authorId))
			return { ...stopped, reason: "not_allowlisted" };
		const hop = (parent?.hop ?? 0) + 1;
		const rootId = parent?.rootMessageId ?? triggerMessageId;
		const forward = hop <= input.maxHops;
		return { forward, hop, rootId, reason: forward ? "bot" : "hop_limit" };
	}
	const rootId = parent?.owner ? parent.rootMessageId : triggerMessageId;
	return { forward: true, hop: 0, rootId, reason: "human" };
}
