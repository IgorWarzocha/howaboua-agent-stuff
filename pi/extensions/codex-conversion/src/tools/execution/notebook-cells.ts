import { parseExecSource } from "../code-mode/exec-contract.ts";
import {
	appendPreview,
	notebookJournal,
	OUTPUT_PREVIEW,
} from "../../shared/notebook-cells.ts";
import type { RuntimeResponse } from "../code-mode/types.ts";
import type { SavedCell, openRevisions } from "./notebook-revisions.ts";

type Book = Awaited<ReturnType<typeof openRevisions>>;

export function notebookCells(book: Book) {
	const journal = notebookJournal(
		book.cells,
		(source) => parseExecSource(source, { allowIsolated: true }).isolated,
	);
	let pending: { id: string; cell: SavedCell } | undefined;
	async function finish(cell: SavedCell, response: RuntimeResponse) {
		const omitted = "[protected output omitted]";
		if (
			response.opaqueOutputs?.length ||
			response.opaqueDeliveryId ||
			cell.output === omitted
		)
			cell.output = omitted;
		else {
			for (const item of response.contentItems) {
				if (cell.output.length >= OUTPUT_PREVIEW) break;
				if (item.type === "input_text") appendPreview(cell, item.text);
			}
			if (response.kind === "result" && response.errorText && !cell.output)
				appendPreview(cell, response.errorText);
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
			try {
				await book.autosave();
			} catch (error) {
				response.contentItems.push({
					type: "input_text",
					text: "Draft not saved; checkpoint before leaving: " + String(error),
				});
			}
		}
		return response;
	}
	return {
		...journal,
		finish,
		assertIdle() {
			if (pending) throw new Error("Collect the running cell first");
		},
		running(id: string) {
			if (!pending || pending.id !== id)
				throw new Error("Unknown notebook cell");
			return pending.cell;
		},
		async failed(cell: SavedCell, aborted: boolean) {
			pending = undefined;
			cell.state = aborted ? "terminated" : "error";
			await book.autosave();
		},
		async edit(number: number, source: string) {
			const added = journal.edit(number, source);
			await book.autosave();
			return added;
		},
	};
}
