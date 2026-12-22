import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { Runtime } from "psychoscript";
import type {
	NotebookCaller,
	NotebookRequest,
	NotebookResult,
} from "./actions.ts";
import type { NotebookToolResponse } from "./client.ts";
import { attach, assertCanLeave, report, type Active } from "./named-book.ts";
import { notebookProject, type NotebookHost } from "./profiles.ts";

export type NotebookResponse = {
	cellId: string;
	kind: "result" | "yielded" | "terminated";
	text: string;
	errorText?: string;
};
export interface NotebookEngine {
	control(
		request: NotebookRequest,
		api: NotebookCaller,
		context: Context,
	): Promise<NotebookResult>;
	snapshot(): Promise<string>;
	shutdown(): Promise<void>;
	execute(
		run: {
			code: string;
			isolated: boolean;
			yieldMs: number;
			maxTokens: number;
		},
		api: ToolExecutionApi,
		context: Context,
	): Promise<NotebookToolResponse>;
	wait(
		id: string,
		options: { yieldMs: number; maxTokens?: number; terminate: boolean },
		api: ToolExecutionApi,
		context: Context,
	): Promise<NotebookToolResponse>;
	busy(): boolean;
	checkpoint(): Promise<void>;
	bindings(): readonly Runtime.SessionBinding[];
	pinned(name: string): boolean;
	cells(): {
		id: string;
		source: string;
		isolated: boolean;
		finished: boolean;
	}[];
}

export type NamedNotebook = ReturnType<typeof createNamedNotebook>;
export function createNamedNotebook(
	create: (snapshot?: string) => NotebookEngine,
	ordinary: NotebookEngine,
	host: NotebookHost,
) {
	let active: Active | undefined;
	let busy = false;
	let closed = false;
	function assertOpen() {
		if (closed) throw new Error("Notebook is closed");
	}
	const engine = () => active?.engine ?? ordinary;
	async function verify(api: NotebookCaller, ctx: Context) {
		assertOpen();
		if (
			active &&
			active.project.key !== (await notebookProject(host, api, ctx, true)).key
		)
			throw new Error("Notebook belongs to a different worktree or session");
	}
	async function control(
		request: NotebookRequest,
		api: NotebookCaller,
		ctx: Context,
	): Promise<NotebookResult> {
		assertOpen();
		ctx.abortSignal?.throwIfAborted();
		if (request.action === "books") {
			const project = await notebookProject(host, api, ctx, true);
			const { names } = await project.request(
				{ action: "list", kind: "book" },
				ctx,
			);
			return report({
				books: names ?? [],
				...(active?.project.key === project.key ? { active: active.name } : {}),
			});
		}
		if (request.action === "status" || request.action === "diagnostics") {
			await verify(api, ctx);
			const result = await engine().control(request, api, ctx);
			if (!active || request.action === "diagnostics") return result;
			return report(
				{ ...result.details, notebook: active.name, dirty: active.dirty },
				active.name +
					(active.dirty ? " (unpublished)" : "") +
					"\n" +
					result.message,
			);
		}
		if (!active && request.action === "list")
			return ordinary.control(request, api, ctx);
		if (busy) throw new Error("Notebook is busy");
		busy = true;
		try {
			active?.journal.assertIdle();
			if (
				request.action === "open" ||
				request.action === "refresh" ||
				request.action === "close"
			) {
				if (engine().busy())
					throw new Error("Collect running cells before opening a notebook");
				if (active) assertCanLeave(active, request.discard);
				else if (request.action !== "open")
					throw new Error("Open a named notebook first");
				if (request.action === "close") {
					const previous = active;
					active = undefined;
					await previous?.engine.shutdown();
					return report({ closed: true }, "Returned to the private notebook");
				}
				const project = await notebookProject(host, api, ctx, true);
				if (active && active.project.key !== project.key)
					throw new Error(
						"Close the notebook from the previous worktree first",
					);
				const name = request.action === "open" ? request.name : active!.name;
				const opened = await project.request(
					{
						action: "open",
						name,
						...(request.action === "open" && request.revision
							? { revision: request.revision }
							: {}),
					},
					ctx,
				);
				ctx.abortSignal?.throwIfAborted();
				assertOpen();
				const next = attach(name, project, opened, create(opened.snapshot));
				try {
					await next.engine.control({ action: "status" }, api, ctx);
					ctx.abortSignal?.throwIfAborted();
					assertOpen();
				} catch (error) {
					await next.engine.shutdown();
					throw error;
				}
				const previous = active;
				active = next;
				await previous?.engine.shutdown();
				const info = next.info();
				const warning = [
					info.warning,
					info.omitted.length
						? "Live-only values not restored: " + info.omitted.join(", ")
						: "",
				]
					.filter(Boolean)
					.join(" ");
				return report({ ...info, warning });
			}
			if (!active) {
				switch (request.action) {
					case "history":
					case "fork":
					case "cells":
					case "cell":
					case "edit":
						throw new Error("Open a named notebook first");
					default:
						return await ordinary.control(request, api, ctx);
				}
			}
			await verify(api, ctx);
			const { journal, cells } = active;
			switch (request.action) {
				case "history":
					return await active.history(ctx);
				case "cells":
					return report({
						total: cells.length,
						cells: journal.page(request.start),
					});
				case "cell":
					return report({
						number: request.number,
						...journal.read(request.number),
					});
				case "edit": {
					const number = journal.edit(request.number, request.source);
					active.dirty = true;
					await active.autosave(ctx);
					return report(
						{ number },
						"Appended cell " +
							number +
							" without running it. Use // notebook:run " +
							number,
					);
				}
				case "load":
				case "save":
				case "list":
					throw new Error(
						"Profiles belong to the private notebook. Use history, checkpoint or fork here.",
					);
				case "pin":
					if (request.hook || request.checkpoint)
						throw new Error("Restore hooks are disabled in named notebooks");
					break;
				case "checkpoint":
				case "fork":
					return await active.save(
						request.action === "fork" ? request.name : undefined,
						api,
						ctx,
					);
			}
			const result = await active.engine.control(request, api, ctx);
			active.dirty = true;
			return result;
		} finally {
			busy = false;
		}
	}
	return {
		control,
		verify,
		get name() {
			return active?.name;
		},
		get engine() {
			return engine();
		},
		get cells() {
			return active?.cells ?? [];
		},
		start(source: string, isolated = false) {
			assertOpen();
			if (busy) throw new Error("Notebook is switching");
			if (!active) return source;
			const code = active.journal.start(source, isolated);
			active.dirty = true;
			return code;
		},
		running(id: string) {
			active?.journal.running(id);
		},
		async finish(response: NotebookResponse, ctx: Context) {
			if (active?.journal.finish(response)) {
				try {
					await active.autosave(ctx);
				} catch (error) {
					return "Draft not saved; checkpoint before leaving: " + String(error);
				}
			}
			return undefined;
		},
		async failed(aborted: boolean, ctx: Context) {
			if (active?.journal.failed(aborted))
				await active.autosave(aborted ? BACKGROUND_CONTEXT : ctx);
		},
		async shutdown() {
			closed = true;
			const previous = active;
			active = undefined;
			try {
				await previous?.engine.shutdown();
			} finally {
				await ordinary.shutdown();
			}
		},
	};
}
