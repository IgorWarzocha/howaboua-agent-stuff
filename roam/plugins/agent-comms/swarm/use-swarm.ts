// The session's swarm, live. Only posts the page lacks travel.

import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { CommsSession, type SwarmSnapshot } from "../contract.ts";
import { useLiveRead } from "../live-read.ts";

const READ = ["revision"] as const;

/** Reads the swarm with every post, asking only for those that came since the last read. */
function swarmReader(
	snapshot: (
		input: { after: number },
		ctx: Context,
	) => Promise<SwarmSnapshot | null>,
) {
	let known: SwarmSnapshot | null = null;
	return async (ctx: Context) => {
		const next = await snapshot({ after: known?.posts.at(-1)?.seq ?? 0 }, ctx);
		// A new swarm on the same board starts with its own posts.
		if (next && next.swarm.threadId === known?.swarm.threadId)
			next.posts = [...known.posts, ...next.posts];
		known = next;
		return next;
	};
}

export function useSwarm(session: SessionId) {
	const hold = useHeld(CommsSession, { session }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	/** Undefined while loading, null without a swarm. */
	const [swarm, setSwarm] = useState<SwarmSnapshot | null>();
	const [error, setError] = useState<string>();

	const load = useMemo(() => {
		if (!read) return;
		const next = swarmReader((input, ctx) => read.swarmSnapshot(input, ctx));
		return async (ctx: Context) => {
			try {
				const found = await next(ctx);
				if (ctx.abortSignal?.aborted) return;
				setSwarm(found);
				setError(undefined);
			} catch (cause) {
				if (!ctx.abortSignal?.aborted)
					setError(cause instanceof Error ? cause.message : String(cause));
			}
		};
	}, [read]);
	useLiveRead(load, held?.data.revision);

	return { swarm, error, send: held?.can.send, unavailable: hold.kind };
}
