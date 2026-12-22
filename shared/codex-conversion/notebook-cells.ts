export type SavedCell = {
	source: string;
	output: string;
	state: "running" | "done" | "error" | "terminated" | "edited";
	from?: number;
};

export const OUTPUT_PREVIEW = 4096;

export function notebookRerun(source: string) {
	const match = /^\/\/ notebook:run ([1-9]\d*)$/.exec(source.trim());
	return match ? Number(match[1]) : undefined;
}

export function appendPreview(cell: SavedCell, text: string | undefined) {
	if (!text || cell.output.length >= OUTPUT_PREVIEW) return;
	if (cell.output && !cell.output.endsWith("\n")) cell.output += "\n";
	cell.output += text.slice(0, OUTPUT_PREVIEW - cell.output.length);
}

export function notebookJournal(
	cells: SavedCell[],
	isIsolated: (source: string) => boolean,
	checkJournal?: (cells: SavedCell[], running: boolean) => void,
) {
	function read(number: number) {
		const cell = cells[number - 1];
		if (!cell) throw new Error("Unknown notebook cell");
		return cell;
	}
	function append(cell: SavedCell) {
		checkJournal?.([...cells, cell], cell.state === "running");
		cells.push(cell);
	}
	return {
		read,
		start(source: string, isolated = false) {
			const cell: SavedCell = { source, output: "", state: "running" };
			const number = notebookRerun(source);
			if (number !== undefined) {
				cell.from = number;
				cell.source = read(cell.from).source;
			} else if (source.trimStart().startsWith("// notebook:run"))
				throw new Error("Use // notebook:run N alone");
			if (isolated || isIsolated(cell.source))
				throw new Error("For isolated work, fork and open a separate notebook");
			append(cell);
			return cell;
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
