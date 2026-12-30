import { invalid, type Tx } from "@earendil-works/pi-roam/v1";
import type { PostRow, StoreEnv } from "./types.ts";

export async function resolveOriginalPost(
	env: StoreEnv,
	tx: Tx,
	target: PostRow,
) {
	// Older reposts can point to another wrapper. Every repost inherits its target's scope.
	while (target.repostOf) {
		const original: PostRow | undefined = await tx.get(env.tables.posts, {
			id: target.repostOf,
		});
		if (
			!original ||
			original.deleted ||
			original.workspace !== target.workspace
		)
			throw invalid("args", "Original post not found");
		target = original;
	}
	return target;
}
