import { setImmediate } from "node:timers/promises";
import type { Context, PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { inventory, type InventoryRow } from "./access.ts";
import { readPage } from "./source.ts";
import { advance, empty, type Progress } from "./totals.ts";

export function list(runtime: ServerRuntime, person: PersonId, ctx: Context) {
	return runtime.host.root(inventory, ctx, {
		principal: { kind: "person", person, name: "" },
	});
}

function step(
	root: string,
	session: SessionId,
	state: Progress,
	person: PersonId,
): Progress {
	const page = readPage(root, session, state, person);
	if ("reset" in page) return { ...empty(), legacy: state.legacy };
	if ("unchanged" in page)
		return state.failed ? { ...state, failed: false } : state;
	if ("end" in page) {
		// During upgrade keep the prior snapshot until every conversation it covered has
		// caught up. A missing or truncated source must not silently replace it with less.
		if (state.legacy) {
			const cursors = new Map(
				state.conversations.map((row) => [row.id, row.bookmark.through]),
			);
			if (
				state.legacy.conversations.some(
					(row) => (cursors.get(row.id) ?? -1) < row.bookmark.through,
				)
			)
				return { ...empty(), legacy: state.legacy, failed: true };
		}
		return {
			...state,
			legacy: null,
			next: 0,
			seq: state.start < 0 ? page.seq : state.start,
			failed: false,
		};
	}
	return advance(state, page.id, page.batch, page.seq, person);
}

export async function collect(
	runtime: ServerRuntime,
	person: PersonId,
	ctx: Context,
	load: (session: SessionId) => Promise<Progress | undefined>,
	save: (session: SessionId, value: Progress) => Promise<boolean>,
	removed: ReadonlySet<SessionId>,
	stillListed: (row: InventoryRow) => Promise<boolean>,
) {
	let pending = await list(runtime, person, ctx);
	// One page per session per round keeps a single long history from starving short chats.

	for (let round = 0; pending.length && round < 1024; round++) {
		const next: InventoryRow[] = [];
		for (const row of pending) {
			const { session } = row;
			ctx.abortSignal?.throwIfAborted();
			const previous = (await load(session)) ?? empty();
			if (!(await stillListed(row))) continue;
			ctx.abortSignal?.throwIfAborted();
			if (removed.has(session)) continue;
			let state: Progress;
			try {
				state = step(runtime.dataDir, session, previous, person);
			} catch {
				// A missing file, locked WAL, or unknown schema is a visible coverage gap. Never report source diagnostics.
				state = previous.failed ? previous : { ...previous, failed: true };
			}
			if (
				state !== previous &&
				(await save(session, state)) &&
				!state.failed &&
				(state.next !== 0 || state.seq < 0)
			)
				next.push(row);
			await setImmediate();
		}
		pending = next;
	}
}
