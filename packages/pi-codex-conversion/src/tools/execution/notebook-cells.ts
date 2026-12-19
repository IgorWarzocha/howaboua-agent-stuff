import { notebookRerun, parseExecSource } from "../code-mode/exec-contract.ts";
import type { RuntimeResponse } from "../code-mode/types.ts";
import type { SavedCell, openRevisions } from "./notebook-revisions.ts";

type Book = Awaited<ReturnType<typeof openRevisions>>;

export function notebookCells(book: Book) {
	const cells = book.cells;
	let pending: { id: string; cell: SavedCell } | undefined;

	function read(number: number) {
		const cell = cells[number - 1];
		if (!cell) throw new Error("Unknown notebook cell");
		return cell;
	}
	function start(source: string) {
		const cell: SavedCell = { source, output: "", state: "running" };
		const number = notebookRerun(source);
		if (number !== undefined) {
			cell.from = number;
			cell.source = read(cell.from).source;
		} else if (source.trimStart().startsWith("// notebook:run"))
			throw new Error("Use // notebook:run N alone");
		if (parseExecSource(cell.source, { allowIsolated: true }).isolated)
			throw new Error("For isolated work, fork and open a separate notebook");
		cells.push(cell);
		return cell;
	}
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
				if (cell.output.length >= 4096) break;
				if (item.type === "input_text" && item.text) {
					if (cell.output && !cell.output.endsWith("\n")) cell.output += "\n";
					cell.output += item.text.slice(0, 4096 - cell.output.length);
				}
			}
			if (response.kind === "result" && response.errorText && !cell.output)
				cell.output = response.errorText.slice(0, 4096);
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
		read,
		start,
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
			read(number);
			cells.push({ source, output: "", state: "edited", from: number });
			await book.autosave();
			return cells.length;
		},
		page(start = 1) {
			return cells.slice(start - 1, start + 49).map((cell, i) => ({
				number: start + i,
				state: cell.state,
				source: cell.source.slice(0, 96),
				from: cell.from,
			}));
		},
	};
}
