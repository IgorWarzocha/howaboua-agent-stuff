import { executionSessionIdentity } from "../code-mode/session-identity.ts";
import type {
	NotebookControlResult,
	ToolExecutionContext,
	RuntimeResponse,
} from "../code-mode/types.ts";
import type {
	CodeModeExecutionClient,
	NotebookClientOptions,
} from "./runtime.ts";
import { openRevisions, listNotebooks } from "./notebook-revisions.ts";
import { notebookCells } from "./notebook-cells.ts";
import type { CodeModeNestedRenderStore } from "../code-mode/trace-render-state.ts";

type Kind = "ts" | "psychoscript-notebook";
type Book = Awaited<ReturnType<typeof openRevisions>>;

export async function notebookClient(
	kind: Kind,
	options: NotebookClientOptions,
	renderStore: CodeModeNestedRenderStore,
) {
	const Client =
		kind === "ts"
			? (await import("../ts-mode/client.ts")).TsNotebookClient
			: (await import("../psychoscript-mode/notebook-client.ts"))
					.PsychoscriptNotebookClient;
	return sharedNotebook(kind, options, (opts) => new Client(opts, renderStore));
}

function identity(ctx: ToolExecutionContext) {
	if (!ctx.extensionContext) throw new Error("Notebook is unavailable here");
	return JSON.stringify([
		ctx.cwd,
		executionSessionIdentity(ctx.extensionContext),
	]);
}

function report(
	details: Record<string, unknown>,
	message = JSON.stringify(details),
): NotebookControlResult {
	return { message, details };
}

export function sharedNotebook(
	kind: Kind,
	options: NotebookClientOptions,
	create: (options: NotebookClientOptions) => CodeModeExecutionClient,
): CodeModeExecutionClient {
	let ordinary: CodeModeExecutionClient | undefined;
	const privateClient = () => (ordinary ??= create(options));
	let active: ReturnType<typeof attach> | undefined;
	let busy = false;
	let ordinaryCalls = 0;
	const yielded = new Set<string>();

	function attach(book: Book, ctx: ToolExecutionContext) {
		return {
			book,
			owner: identity(ctx),
			cells: notebookCells(book),
			engine: create({
				...options,
				profile: undefined,
				namedNotebookDir: book.scratch,
			}),
			dirty: false,
			liveOnly: [] as string[],
		};
	}
	async function detach() {
		const previous = active;
		active = undefined;
		if (!previous) return;
		try {
			await previous.engine.shutdown();
		} finally {
			await previous.book.close();
		}
	}
	async function exclusive<T>(
		ctx: ToolExecutionContext,
		action: () => Promise<T>,
	) {
		if (busy) throw new Error("Notebook is busy");
		busy = true;
		try {
			if (active && active.owner !== identity(ctx))
				throw new Error(
					"This notebook belongs to another session. Ask the user to reload.",
				);
			return await action();
		} finally {
			busy = false;
		}
	}

	async function ordinaryCell(
		call: (engine: CodeModeExecutionClient) => Promise<RuntimeResponse>,
		id?: string,
	) {
		if (busy) throw new Error("Notebook is switching");
		ordinaryCalls++;
		try {
			const response = await call(privateClient());
			if (id) yielded.delete(id);
			if (response.kind === "yielded") yielded.add(response.cellId);
			return response;
		} finally {
			ordinaryCalls--;
		}
	}

	function requireActive() {
		if (!active) throw new Error("Open a named notebook first");
		return active;
	}
	return {
		execute(source, ctx, signal, tools) {
			if (!active)
				return ordinaryCell((engine) =>
					engine.execute(source, ctx, signal, tools),
				);
			return exclusive(ctx, async () => {
				const current = requireActive();
				current.cells.assertIdle();
				const cell = current.cells.start(source);
				current.dirty = true;
				try {
					return current.cells.finish(
						cell,
						await current.engine.execute(cell.source, ctx, signal, tools),
					);
				} catch (error) {
					await current.cells.failed(cell, !!signal?.aborted);
					throw error;
				}
			});
		},
		wait(id, ms, ctx, signal) {
			if (!active)
				return ordinaryCell((engine) => engine.wait(id, ms, ctx, signal), id);
			return exclusive(ctx, async () => {
				const { cells, engine } = requireActive();
				const cell = cells.running(id);
				try {
					return cells.finish(cell, await engine.wait(id, ms, ctx, signal));
				} catch (error) {
					if (signal?.aborted) {
						await engine.terminate(id, ctx);
						await cells.failed(cell, true);
					}
					throw error;
				}
			});
		},
		terminate(id, ctx, signal) {
			if (!active)
				return ordinaryCell((engine) => engine.terminate(id, ctx, signal), id);
			return exclusive(ctx, async () => {
				const { cells, engine } = requireActive();
				return cells.finish(
					cells.running(id),
					await engine.terminate(id, ctx, signal),
				);
			});
		},
		async controlNotebook(request, ctx, signal) {
			if (request.action === "books")
				return report({
					books: await listNotebooks(options.agentDir, ctx.cwd, kind),
					active: active?.book.name,
				});
			if (
				active &&
				(request.action === "status" || request.action === "diagnostics")
			) {
				const current = active;
				if (current.owner !== identity(ctx))
					throw new Error("Notebook belongs to a different session");
				const result = await current.engine.controlNotebook!(
					request,
					ctx,
					signal,
				);
				if (request.action === "diagnostics") return result;
				return report(
					{
						...result.details,
						notebook: current.book.name,
						dirty: current.dirty,
					},
					current.book.name +
						(current.dirty ? " (unpublished)" : "") +
						"\n" +
						result.message,
				);
			}
			if (!active && request.action !== "open") {
				switch (request.action) {
					case "history":
					case "refresh":
					case "close":
					case "fork":
					case "cells":
					case "cell":
					case "edit":
						throw new Error("Open a named notebook first");
					default:
						return privateClient().controlNotebook!(request, ctx, signal);
				}
			}
			return exclusive(ctx, async () => {
				signal?.throwIfAborted();
				active?.cells.assertIdle();
				if (
					request.action === "open" ||
					request.action === "close" ||
					request.action === "refresh"
				) {
					if (ordinaryCalls || yielded.size)
						throw new Error("Collect running cells before opening a notebook");
					if (
						active &&
						!request.discard &&
						(active.dirty || active.liveOnly.length)
					)
						throw new Error(
							"Checkpoint or fork first. Drafts contain cells, not live values. Pass discard:true to leave without saving live state." +
								(active.liveOnly.length
									? " Live-only: " + active.liveOnly.join(", ")
									: ""),
						);
					if (request.action === "close") {
						await detach();
						return report({ closed: true }, "Returned to the private notebook");
					}
					const name =
						request.action === "open"
							? request.name
							: requireActive().book.name;
					const revision =
						request.action === "open" ? request.revision : undefined;
					const book = await openRevisions(
						options.agentDir,
						ctx.cwd,
						kind,
						name,
						{ revision },
					);
					try {
						const info = await book.info();
						const next = attach(book, ctx);
						await detach();
						active = next;
						const warning = info.omitted?.length
							? [
									info.warning,
									"Live-only values not restored: " + info.omitted.join(", "),
								]
									.filter(Boolean)
									.join(" ")
							: info.warning;
						return report({ ...info, warning, total: book.cells.length });
					} catch (error) {
						await book.close();
						throw error;
					}
				}
				const current = requireActive();
				const { book, cells, engine } = current;
				switch (request.action) {
					case "history":
						return report({
							...(await book.info()),
							dirty: current.dirty,
							total: book.cells.length,
						});
					case "cells":
						return report({
							total: book.cells.length,
							cells: cells.page(request.start),
						});
					case "cell":
						return report({
							number: request.number,
							...cells.read(request.number),
						});
					case "edit": {
						current.dirty = true;
						const number = await cells.edit(request.number, request.source);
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
				}
				if (request.action === "checkpoint" || request.action === "fork") {
					const result = await engine.controlNotebook!(
						{ action: "checkpoint" },
						ctx,
						signal,
					);
					const skipped = result.details["liveOnly"];
					current.liveOnly = Array.isArray(skipped) ? skipped.map(String) : [];
					if (request.action === "fork") {
						const fork = await book.fork(request.name, current.liveOnly);
						current.dirty = false;
						try {
							return report(
								{ ...result.details, ...(await fork.info()) },
								result.message +
									"\nCreated " +
									request.name +
									". Still in " +
									book.name +
									".",
							);
						} finally {
							await fork.close();
						}
					}
					const saved = await book.publish(current.liveOnly);
					current.dirty = false;
					return report(
						{ ...result.details, ...saved },
						result.message +
							"\n" +
							(saved.conflict
								? "Head unchanged. Recover with open revision "
								: "Published ") +
							saved.revision,
					);
				}
				const result = await engine.controlNotebook!(request, ctx, signal);
				current.dirty = true;
				return result;
			});
		},
		async checkpoint() {
			await ordinary?.checkpoint?.();
			await active?.engine.checkpoint?.();
		},
		clearOpaqueResults() {
			ordinary?.clearOpaqueResults?.();
			active?.engine.clearOpaqueResults?.();
		},
		async shutdown() {
			try {
				await detach();
			} finally {
				await ordinary?.shutdown();
			}
		},
	};
}
