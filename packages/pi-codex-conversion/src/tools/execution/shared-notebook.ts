import { executionSessionIdentity } from "../code-mode/session-identity.ts";
import { parseExecSource } from "../code-mode/exec-contract.ts";
import type {
	RuntimeResponse,
	ToolExecutionContext,
} from "../code-mode/types.ts";
import type {
	CodeModeExecutionClient,
	NotebookClientOptions,
} from "./runtime.ts";
import { openRevisions, type SavedCell } from "./notebook-revisions.ts";
import type { CodeModeNestedRenderStore } from "../code-mode/trace-render-state.ts";

export async function openWorkshop(
	kind: "ts" | "psychoscript-notebook",
	name: string,
	options: NotebookClientOptions,
	renderStore: CodeModeNestedRenderStore,
) {
	const Client =
		kind === "ts"
			? (await import("../ts-mode/client.ts")).TsNotebookClient
			: (await import("../psychoscript-mode/notebook-client.ts"))
					.PsychoscriptNotebookClient;
	return sharedNotebook(
		kind,
		name,
		options,
		(opts) => new Client(opts, renderStore),
	);
}

export function sharedNotebook(
	kind: "ts" | "psychoscript-notebook",
	name: string,
	options: NotebookClientOptions,
	create: (options: NotebookClientOptions) => CodeModeExecutionClient,
): CodeModeExecutionClient {
	type Book = Awaited<ReturnType<typeof openRevisions>>;
	let opening: Promise<Book> | undefined;
	let client: CodeModeExecutionClient | undefined;
	let owner: string | undefined;
	let busy = false;
	let pending: { id: string; cell: SavedCell } | undefined;
	const open = async (ctx: ToolExecutionContext) => {
		if (!ctx.extensionContext) throw new Error("Notebook requires Pi");
		const id = JSON.stringify([
			ctx.cwd,
			executionSessionIdentity(ctx.extensionContext),
		]);
		if (owner && owner !== id)
			throw new Error(
				"Open this notebook in a fresh Pi process after changing sessions",
			);
		owner = id;
		const book = await (opening ??= openRevisions(
			options.agentDir,
			ctx.cwd,
			kind,
			name,
		));
		client ??= create({
			...options,
			profile: undefined,
			workshopDir: book.scratch,
		});
		return { book, engine: client };
	};
	async function exclusive<T>(action: () => Promise<T>) {
		if (busy) throw new Error("Notebook is busy");
		busy = true;
		try {
			return await action();
		} finally {
			busy = false;
		}
	}
	function finish(cell: SavedCell, response: RuntimeResponse) {
		if (
			response.opaqueOutputs?.length ||
			response.opaqueDeliveryId ||
			cell.output === "[protected output omitted]"
		)
			cell.output = "[protected output omitted]";
		else
			for (const item of response.contentItems) {
				if (cell.output.length >= 4096) break;
				if (item.type === "input_text" && item.text)
					cell.output += item.text.slice(0, 4096 - cell.output.length);
			}
		if (response.kind === "yielded") pending = { id: response.cellId, cell };
		else {
			pending = undefined;
			cell.state =
				response.kind === "terminated" || response.missingCell
					? "terminated"
					: response.errorText
						? "error"
						: "done";
		}
		return response;
	}
	return {
		execute(source, ctx, signal, tools) {
			return exclusive(async () => {
				if (pending) throw new Error("Collect the running cell first");
				const { book, engine } = await open(ctx);
				const command =
					/^\/\/ notebook:(run|edit) ([1-9]\d*)(?:\r?\n([\s\S]*))?$/.exec(
						source.trim(),
					);
				const cell: SavedCell = { source, output: "", state: "running" };
				if (command) {
					cell.from = Number(command[2]);
					const prior = book.cells[cell.from - 1];
					if (!prior) throw new Error("Unknown notebook cell");
					if (command[1] === "run" && command[3])
						throw new Error("Use notebook:edit for replacement source");
					cell.source =
						command[1] === "run" ? prior.source : (command[3] ?? "");
				}
				if (parseExecSource(cell.source, { allowIsolated: true }).isolated)
					throw new Error("Use a separate session for isolated workshop cells");
				book.cells.push(cell);
				try {
					return finish(
						cell,
						await engine.execute(cell.source, ctx, signal, tools),
					);
				} catch (error) {
					cell.state = signal?.aborted ? "terminated" : "error";
					throw error;
				}
			});
		},
		wait(id, ms, ctx, signal) {
			return exclusive(async () => {
				if (!pending || pending.id !== id)
					throw new Error("Unknown notebook cell");
				const { engine } = await open(ctx);
				const cell = pending.cell;
				try {
					return finish(cell, await engine.wait(id, ms, ctx, signal));
				} catch (error) {
					if (signal?.aborted) {
						// A pre-aborted wait may not have reached the engine yet.
						await engine.terminate(id, ctx);
						cell.state = "terminated";
						pending = undefined;
					}
					throw error;
				}
			});
		},
		terminate(id, ctx, signal) {
			return exclusive(async () => {
				if (!pending || pending.id !== id)
					throw new Error("Unknown notebook cell");
				const { engine } = await open(ctx);
				return finish(pending.cell, await engine.terminate(id, ctx, signal));
			});
		},
		async controlNotebook(request, ctx, signal) {
			const { book, engine } = await open(ctx);
			if (
				request.action === "status" &&
				request.query &&
				/^(cells(?::[1-9]\d*)?|cell:[1-9]\d*)$/.test(request.query)
			) {
				const info = await book.info();
				const start = Number(request.query.split(":")[1] ?? 1) - 1;
				const cells = request.query.startsWith("cells")
					? book.cells.slice(start, start + 50).map((c, i) => ({
							n: start + i + 1,
							state: c.state,
							source: c.source.slice(0, 96),
							from: c.from,
						}))
					: book.cells[start];
				if (!cells) throw new Error("Unknown notebook cell");
				return {
					message: JSON.stringify({ ...info, total: book.cells.length, cells }),
					details: info,
				};
			}
			const control = () => engine.controlNotebook!(request, ctx, signal);
			if (request.action === "status" || request.action === "diagnostics")
				return control();
			return exclusive(async () => {
				if (pending) throw new Error("Collect the running cell first");
				if (
					request.action === "save" ||
					request.action === "load" ||
					request.action === "list"
				)
					throw new Error(
						"Workshop: use checkpoint and status query cells, not profiles",
					);
				if (request.action === "pin" && (request.hook || request.checkpoint))
					throw new Error(
						"Custom restore hooks are disabled in shared notebooks",
					);
				const result = await control();
				if (request.action !== "checkpoint") return result;
				const saved = await book.publish();
				return {
					message:
						(book.warning ? book.warning + "; detached.\n" : "") +
						result.message +
						"\n" +
						(saved.conflict
							? "Conflict: head unchanged. Reopen with PI_WORKSHOP_REVISION="
							: "Published ") +
						saved.revision,
					details: { ...result.details, ...saved },
				};
			});
		},
		async checkpoint() {
			await client?.checkpoint?.();
		},
		clearOpaqueResults() {
			client?.clearOpaqueResults?.();
		},
		async shutdown() {
			try {
				await client?.shutdown();
			} finally {
				await (await opening)?.close();
			}
		},
	};
}
