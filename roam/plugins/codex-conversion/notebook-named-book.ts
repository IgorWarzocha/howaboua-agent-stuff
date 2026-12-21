import { randomUUID } from "node:crypto";
import type { Context, JsonObject } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { NotebookResult } from "./notebook-actions.ts";
import { notebookCells } from "./notebook-named-cells.ts";
import type { Reply, SavedCell } from "./notebook-named-contract.ts";
import type { notebookProject } from "./notebook-profiles.ts";
import type { NotebookEngine } from "./notebook-named.ts";

export function report(
	details: JsonObject,
	message = JSON.stringify(details),
): NotebookResult {
	return { message, details };
}

type Project = Awaited<ReturnType<typeof notebookProject>>;
export function attach(
	name: string,
	project: Project,
	opened: Reply,
	engine: NotebookEngine,
) {
	const cells: SavedCell[] = opened.cells ?? [];
	let history: Reply = {
		head: opened.head,
		versions: opened.versions,
		candidates: opened.candidates,
		drafts: opened.drafts,
	};
	let base = opened.revision ?? "new";
	let checkpoint = opened.checkpoint ?? "new";
	let draft: string | undefined;
	let omitted = opened.omitted ?? [];
	let warning = opened.warning ?? "";
	const book = {
		name,
		project,
		engine,
		cells,
		journal: notebookCells(cells),
		dirty: false,
		liveOnly: [] as string[],
		info() {
			return {
				name,
				kind: "psychoscript-notebook",
				base,
				head: history.head ?? "new",
				warning,
				omitted,
				versions: [...(history.versions ?? []), ...(history.candidates ?? [])],
				drafts: history.drafts ?? [],
				...(draft ? { draft } : {}),
				total: cells.length,
			};
		},
		async history(ctx: Context) {
			history = await project.request({ action: "history", name }, ctx);
			return report({ ...book.info(), dirty: book.dirty });
		},
		async autosave(ctx: Context) {
			const id = draft ?? "draft-" + randomUUID();
			history = await project.request(
				{ action: "draft", name, id, base: checkpoint, cells },
				ctx,
			);
			draft = id;
		},
		async save(
			target: string | undefined,
			api: ToolExecutionApi,
			ctx: Context,
		) {
			const result = await engine.control({ action: "checkpoint" }, api, ctx);
			const skipped = result.details.liveOnly;
			book.liveOnly = Array.isArray(skipped) ? skipped.map(String) : [];
			const snapshot = await engine.snapshot();
			ctx.abortSignal?.throwIfAborted();
			const saved = await project.request(
				{
					action: target === undefined ? "publish" : "fork",
					name: target ?? name,
					base,
					cells,
					omitted: book.liveOnly,
					snapshot,
					...(draft ? { draft } : {}),
				},
				ctx,
			);
			const revision = saved.revision;
			if (!revision)
				throw new Error(
					"Notebook commit outcome unknown; inspect history before retrying",
				);
			book.dirty = false;
			if (target !== undefined) {
				return report(
					{
						...result.details,
						name: target,
						kind: "psychoscript-notebook",
						base: revision,
						head: revision,
						versions: [revision],
						drafts: [],
						omitted: book.liveOnly,
						warning: "",
					},
					result.message + "\nCreated " + target + ". Still in " + name + ".",
				);
			}
			history = saved;
			base = checkpoint = revision;
			omitted = book.liveOnly;
			draft = undefined;
			warning = saved.conflict ? "Detached revision; fork to publish." : "";
			return report(
				{ ...result.details, revision, conflict: !!saved.conflict },
				result.message +
					"\n" +
					(saved.conflict
						? "Head unchanged. Recover with open revision "
						: "Published ") +
					revision,
			);
		},
	};
	return book;
}
export type Active = ReturnType<typeof attach>;

export function assertCanLeave(current: Active, discard?: boolean) {
	if (!discard && (current.dirty || current.liveOnly.length))
		throw new Error(
			"Checkpoint or fork first. Drafts contain cells, not live values. Pass discard:true to leave without saving live state." +
				(current.liveOnly.length
					? " Live-only: " + current.liveOnly.join(", ")
					: ""),
		);
}
