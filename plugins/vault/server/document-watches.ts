import {
	type CallerKey,
	type Context,
	type Ctx,
	reportError,
	type ThingId,
	untilAborted,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { Gives } from "@earendil-works/pi-roam/v1/server";
import type { DiscoveredSnapshot } from "./roam-source.ts";

type Stop = () => Promise<void>;
export type ViewerContext = Context & Pick<Ctx, "get">;
export interface DocumentWatches {
	beforeGrants(workspace: WorkspaceId): Promise<void>;
	beforeChildren(workspace: WorkspaceId): Promise<void>;
	beforeRead(workspace: WorkspaceId, thing: ThingId): Promise<void>;
	beforeCanvas(workspace: WorkspaceId, thing: ThingId): Promise<void>;
	retain(
		snapshot: Pick<DiscoveredSnapshot, "workspaces" | "notes" | "grantPlaces">,
	): void;
}

// Discovery supplies only workspaces and documents the viewer may read. Attach
// before reading so an edit during the initial scan cannot slip past the index.
export async function followDocuments(
	ctx: ViewerContext,
	callerKey: CallerKey,
	changed: () => void,
	attach: (watches: DocumentWatches) => () => void,
) {
	const entries = new Map<string, Promise<Stop>>();
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const schedule = async () => {
		if (closed || ctx.abortSignal?.aborted) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (!closed && !ctx.abortSignal?.aborted) changed();
		}, 250);
	};

	const openChildren = async (workspace: WorkspaceId): Promise<Stop> => {
		const ref = await ctx.get(Workspace, { workspace });
		try {
			const watch = await ref.children.watch(ctx);
			// Activity and recency order are irrelevant to document discovery.
			const structure = () =>
				JSON.stringify(
					watch.value.rows
						.map((row) =>
							JSON.stringify([row.workspace, row.name, row.kind, row.leaf]),
						)
						.sort(),
				);
			let previous = structure();
			watch.start(async () => {
				const next = structure();
				if (next === previous) return;
				previous = next;
				await schedule();
			});
			return async () => {
				try {
					await watch.stop();
				} finally {
					ref.release();
				}
			};
		} catch (error) {
			ref.release();
			throw error;
		}
	};

	const open = async (
		workspace: WorkspaceId,
		thing: ThingId,
		canvas: boolean,
	): Promise<Stop> => {
		const ref = canvas
			? await ctx.get(BoardKind.contract, { workspace, thing })
			: await ctx.get(DocumentKind.contract, { workspace, thing });
		try {
			const member =
				"items" in ref ? ref.items : "text" in ref ? ref.text : undefined;
			if (!member) throw new Error("Content is unavailable");
			const watch = await member.watch(ctx);
			watch.start(schedule);
			return async () => {
				try {
					await watch.stop();
				} finally {
					ref.release();
				}
			};
		} catch (error) {
			ref.release();
			throw error;
		}
	};

	const remove = async (key: string) => {
		const entry = entries.get(key);
		entries.delete(key);
		try {
			const stop = await entry;
			await stop?.();
		} catch (error) {
			reportError("vault: could not stop document watch", error, ctx);
		}
	};
	const ensure = async (key: string, start: () => Promise<Stop>) => {
		if (closed) return;
		let entry = entries.get(key);
		if (!entry) {
			entry = start().catch((error) => {
				if (entries.get(key) === entry) entries.delete(key);
				if (!closed)
					reportError("vault: could not follow document changes", error, ctx);
				return async () => {};
			});
			entries.set(key, entry);
		}
		await entry;
	};
	const detach = attach({
		beforeGrants(workspace) {
			return ensure("grants/" + workspace, async () => {
				const ref = await ctx.get(Gives, { workspace, callerKey });
				try {
					const watch = await ref.answers.watch(ctx);
					watch.start(schedule);
					return async () => {
						try {
							await watch.stop();
						} finally {
							ref.release();
						}
					};
				} catch (error) {
					ref.release();
					throw error;
				}
			});
		},
		beforeChildren(workspace) {
			return ensure("children/" + workspace, () => openChildren(workspace));
		},
		beforeRead(workspace, thing) {
			return ensure(workspace + "/" + thing, () =>
				open(workspace, thing, false),
			);
		},
		beforeCanvas(workspace, thing) {
			return ensure(workspace + "/" + thing, () =>
				open(workspace, thing, true),
			);
		},
		retain({ workspaces, notes, grantPlaces }) {
			const keep = new Set<string>();
			for (const workspace of grantPlaces) keep.add("grants/" + workspace);
			for (const ws of workspaces) {
				if (ws.sharedOnly) continue;
				if (!ws.leaf) keep.add("children/" + ws.workspaceId);
			}
			for (const note of notes) keep.add(note.workspaceId + "/" + note.thingId);
			for (const key of entries.keys()) if (!keep.has(key)) void remove(key);
		},
	});
	try {
		await untilAborted(ctx);
	} finally {
		closed = true;
		clearTimeout(timer);
		detach();
		await Promise.all(Array.from(entries.keys(), remove));
	}
}
