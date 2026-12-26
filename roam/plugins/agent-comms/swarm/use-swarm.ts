// The session's swarm, live. The worker's revision says when something changed. Only posts the page lacks travel, and
// changes that land during a read join into one more, so a busy board never holds the pane back.

import {
	BACKGROUND_CONTEXT,
	type SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { CommsSession, type SwarmSnapshot } from "../contract.ts";

const READ = ["revision"] as const;

export function useSwarm(session: SessionId) {
	const hold = useHeld(CommsSession, { session }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const revision = held?.data.revision;
	/** Undefined while loading, null without a swarm. */
	const [swarm, setSwarm] = useState<SwarmSnapshot | null>();
	const [error, setError] = useState<string>();
	const pull = useRef<() => Promise<void>>(undefined);

	useEffect(() => {
		if (!read) return;
		const controller = new AbortController();
		const { signal } = controller;
		const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
		let known: SwarmSnapshot | null = null;
		let reading = false;
		let stale = false;
		pull.current = async () => {
			stale = true;
			if (reading) return;
			reading = true;
			try {
				while (stale) {
					stale = false;
					const next = await read.swarmSnapshot(
						{ after: known?.posts.at(-1)?.seq ?? 0 },
						context,
					);
					if (signal.aborted) return;
					// A new swarm on the same board starts with its own posts.
					if (next && next.swarm.threadId === known?.swarm.threadId)
						next.posts = [...known.posts, ...next.posts];
					known = next;
					setSwarm(next);
					setError(undefined);
				}
			} catch (cause) {
				if (!signal.aborted)
					setError(cause instanceof Error ? cause.message : String(cause));
			} finally {
				reading = false;
			}
		};
		return () => {
			controller.abort();
			pull.current = undefined;
		};
	}, [read]);

	useEffect(() => {
		if (revision !== undefined) void pull.current?.();
	}, [read, revision]);

	return { swarm, error, send: held?.can.send, unavailable: hold.kind };
}
