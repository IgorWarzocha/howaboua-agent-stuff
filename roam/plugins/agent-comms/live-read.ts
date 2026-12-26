// Reads that follow the worker's revision. Changes that land during a read join into one more, so a busy board never
// holds a pane back by restarting its read.

import {
	BACKGROUND_CONTEXT,
	type Context,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { useEffect, useRef } from "react";

/** Runs `load` for every revision. A new `load` replaces the old one, whose signal aborts. `load` keeps its failures. */
export function useLiveRead(
	load: ((ctx: Context) => Promise<void>) | undefined,
	revision: number | undefined,
) {
	const pull = useRef<() => Promise<void>>(undefined);

	useEffect(() => {
		if (!load) return;
		const controller = new AbortController();
		const ctx = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
		let reading = false;
		let stale = false;
		pull.current = async () => {
			stale = true;
			if (reading) return;
			reading = true;
			try {
				while (stale && !controller.signal.aborted) {
					stale = false;
					await load(ctx);
				}
			} finally {
				reading = false;
			}
		};
		return () => {
			controller.abort();
			pull.current = undefined;
		};
	}, [load]);

	useEffect(() => {
		if (revision !== undefined) void pull.current?.();
	}, [load, revision]);
}
