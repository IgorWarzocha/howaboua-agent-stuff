import {
	checkJournal,
	OUTPUT_PREVIEW,
	type SavedCell,
} from "./notebook-named-contract.ts";
import type { NotebookResponse } from "./notebook-named.ts";

export function notebookCells(cells: SavedCell[]) {
	let pending: { id?: string; cell: SavedCell } | undefined;
	function read(number: number) {
		const cell = cells[number - 1];
		if (!cell) throw new Error("Unknown notebook cell");
		return cell;
	}
	function assertIdle() {
		if (pending) throw new Error("Collect the running cell first");
	}
	function append(cell: SavedCell) {
		assertIdle();
		checkJournal([...cells, cell], cell.state === "running");
		cells.push(cell);
	}
	function start(source: string, isolated: boolean) {
		const cell: SavedCell = { source, output: "", state: "running" };
		const match = /^\/\/ notebook:run ([1-9]\d*)$/.exec(source.trim());
		if (match) {
			cell.from = Number(match[1]);
			cell.source = read(cell.from).source;
		} else if (source.trimStart().startsWith("// notebook:run"))
			throw new Error("Use // notebook:run N alone");
		const first = cell.source.split("\n", 1)[0]?.trimStart();
		if (
			isolated ||
			(first?.startsWith("// @exec:") &&
				JSON.parse(first.slice("// @exec:".length))?.isolated)
		)
			throw new Error("For isolated work, fork and open a separate notebook");
		append(cell);
		pending = { cell };
		return cell.source;
	}
	return {
		read,
		start,
		assertIdle,
		running(id: string) {
			if (!pending || pending.id !== id)
				throw new Error("Unknown notebook cell");
		},
		finish(response: NotebookResponse) {
			if (!pending) throw new Error("No running notebook cell");
			const { cell } = pending;
			if (response.text)
				cell.output = (
					cell.output +
					(cell.output && !cell.output.endsWith("\n") ? "\n" : "") +
					response.text
				).slice(0, OUTPUT_PREVIEW);
			if (!cell.output && response.errorText)
				cell.output = response.errorText.slice(0, OUTPUT_PREVIEW);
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
			read(number);
			append({ source, output: "", state: "edited", from: number });
			return cells.length;
		},
		page(start = 1) {
			return cells.slice(start - 1, start + 49).map((cell, i) => ({
				number: start + i,
				state: cell.state,
				source: cell.source.slice(0, 96),
				...(cell.from ? { from: cell.from } : {}),
			}));
		},
	};
}
