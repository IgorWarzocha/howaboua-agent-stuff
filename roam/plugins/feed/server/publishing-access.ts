import {
	invalid,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ComposeInput } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { type FeedCaller, requireParticipation } from "./access.ts";
import { optWs, type StoreEnv } from "./types.ts";

// A reply inherits the parent scope unless explicitly placed elsewhere.
// Both scheduling and delivery must check the destination and any public interaction.
export async function requirePublishAccess(
	env: StoreEnv,
	caller: FeedCaller,
	input: Static<typeof ComposeInput>,
	ctx: RoamContext,
) {
	if (caller.kind !== "person") return;
	const scopes = new Set<WorkspaceId | null>();
	if (input.workspace || !input.replyTo) scopes.add(input.workspace ?? null);
	if (input.replyTo || input.quoteOf) {
		await env.tx(async (tx) => {
			for (const id of [input.replyTo, input.quoteOf]) {
				if (!id) continue;
				const target = await tx.get(env.tables.posts, { id });
				if (!target) throw invalid("args", "Post not found");
				scopes.add(optWs(target.workspace));
			}
		}, ctx);
	}
	for (const scope of scopes) {
		await requireParticipation(caller, scope, env.runtime(), ctx);
	}
}
