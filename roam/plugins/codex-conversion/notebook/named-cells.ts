import { checkJournal, type SavedCell } from "./named-contract.ts";
import { appendPreview, notebookJournal } from "../shared/notebook-cells.ts";
import type { NotebookResponse } from "./named.ts";

export function notebookCells(cells: SavedCell[]) {
	let pending: { id?: string; cell: SavedCell } | undefined;
	const journal = notebookJournal(
		cells,
		(source) => {
			const first = source.split("\n", 1)[0]?.trimStart();
			return Boolean(
				first?.startsWith("// @exec:") &&
				JSON.parse(first.slice("// @exec:".length))?.isolated,
			);
		},
		checkJournal,
	);
	function assertIdle() {
		if (pending) throw new Error("Collect the running cell first");
	}
	return {
		...journal,
		start(source: string, isolated: boolean) {
			assertIdle();
			const cell = journal.start(source, isolated);
			pending = { cell };
			return cell.source;
		},
		assertIdle,
		running(id: string) {
			if (!pending || pending.id !== id)
				throw new Error("Unknown notebook cell");
		},
		finish(response: NotebookResponse) {
			if (!pending) throw new Error("No running notebook cell");
			const { cell } = pending;
			appendPreview(cell, response.text);
			if (!cell.output && response.errorText)
				appendPreview(cell, response.errorText);
			if (response.kind === "yielded") {
				pending.id = response.cellId;
				return false;
			}
			pending = undefined;
			cell.state =
				response.kind === "terminated"
					? "terminated"
					: response.errorText
						? "error"
						: "done";
			return true;
		},
		failed(aborted: boolean) {
			if (!pending) return false;
			pending.cell.state = aborted ? "terminated" : "error";
			pending = undefined;
			return true;
		},
		edit(number: number, source: string) {
			assertIdle();
			return journal.edit(number, source);
		},
	};
}
