// Turns one drawing of a bot in all its moods, a grid of small figures, into a sheet as pets have (`pet.ts`).
import { CELL, COLUMNS } from "../pet.ts";
import { type Pixels, readPng, writePng } from "./png.ts";

/** The drawing's rows, top to bottom, with the sheet's rows each of them fills. */
const DRAWN = [
	{ mood: "resting", rows: [[0, 6]] },
	{
		mood: "working",
		rows: [
			[7, 6],
			[1, 8],
			[2, 8],
		],
	},
	{ mood: "waiting", rows: [[6, 6]] },
	{
		mood: "done",
		rows: [
			[4, 5],
			[3, 4],
			[8, 6],
		],
	},
	{ mood: "failed", rows: [[5, 8]] },
] as const;
const ACROSS = 6;
const SHEET_ROWS = 9;
/** Fainter is background. */
const FAINT = 90;
/** Smaller specks belong to nobody, as a share of an even cell. */
const SPECK = 0.002;
const PADDING = 8;

type Box = { left: number; top: number; right: number; bottom: number };
type Figure = Box & { ids: Set<number>; size: number };

/** Everything that hangs together, by its number. 0: background. */
function parts({ width, height, data }: Pixels) {
	const owner = new Uint32Array(width * height);
	const found: (Box & { id: number; size: number })[] = [];
	const queue = new Uint32Array(width * height);
	for (let start = 0; start < owner.length; start++) {
		if (owner[start] || data[start * 4 + 3]! < FAINT) continue;
		const id = found.length + 1;
		const box = { id, left: width, top: height, right: 0, bottom: 0, size: 0 };
		let end = 0;
		queue[end++] = start;
		owner[start] = id;
		for (let at = 0; at < end; at++) {
			const pixel = queue[at]!;
			const x = pixel % width;
			const y = (pixel - x) / width;
			box.left = Math.min(box.left, x);
			box.right = Math.max(box.right, x + 1);
			box.top = Math.min(box.top, y);
			box.bottom = Math.max(box.bottom, y + 1);
			for (const [next, inside] of [
				[pixel - 1, x > 0],
				[pixel + 1, x < width - 1],
				[pixel - width, y > 0],
				[pixel + width, y < height - 1],
			] as const) {
				if (!inside || owner[next] || data[next * 4 + 3]! < FAINT) continue;
				owner[next] = id;
				queue[end++] = next;
			}
		}
		found.push({ ...box, size: end });
	}
	return { owner, found };
}

/** Which figure each part belongs to: the cell its middle is in. */
function figures(
	{ width, height }: Pixels,
	found: ReturnType<typeof parts>["found"],
) {
	const cells: (Figure | undefined)[][] = DRAWN.map(() => Array(ACROSS));
	const speck = ((width * height) / (ACROSS * DRAWN.length)) * SPECK;
	for (const { id, size, ...box } of found) {
		if (size < speck) continue;
		const column = Math.floor(((box.left + box.right) / 2 / width) * ACROSS);
		const row = Math.floor(
			((box.top + box.bottom) / 2 / height) * DRAWN.length,
		);
		const old = cells[row]![column];
		cells[row]![column] = old
			? {
					left: Math.min(old.left, box.left),
					top: Math.min(old.top, box.top),
					right: Math.max(old.right, box.right),
					bottom: Math.max(old.bottom, box.bottom),
					ids: old.ids.add(id),
					size: old.size + size,
				}
			: { ...box, ids: new Set([id]), size };
	}
	return cells;
}

/** Averages the pixels a smaller one covers, each by how solid it is. */
function draw(
	from: Pixels,
	owner: Uint32Array,
	figure: Figure,
	scale: number,
	to: { data: Uint8Array; width: number },
	x: number,
	y: number,
) {
	const wide = Math.max(1, Math.round((figure.right - figure.left) * scale));
	const tall = Math.max(1, Math.round((figure.bottom - figure.top) * scale));
	for (let row = 0; row < tall; row++)
		for (let column = 0; column < wide; column++) {
			const sum = [0, 0, 0, 0];
			let count = 0;
			const top = figure.top + Math.floor(row / scale);
			const left = figure.left + Math.floor(column / scale);
			const bottom = Math.max(
				top + 1,
				figure.top + Math.floor((row + 1) / scale),
			);
			const right = Math.max(
				left + 1,
				figure.left + Math.floor((column + 1) / scale),
			);
			for (let v = top; v < Math.min(bottom, from.height); v++)
				for (let u = left; u < Math.min(right, from.width); u++) {
					count++;
					const pixel = v * from.width + u;
					if (!figure.ids.has(owner[pixel]!)) continue;
					const solid = from.data[pixel * 4 + 3]!;
					for (let i = 0; i < 3; i++)
						sum[i]! += from.data[pixel * 4 + i]! * solid;
					sum[3]! += solid;
				}
			if (!sum[3]) continue;
			to.data.set(
				[sum[0]! / sum[3], sum[1]! / sum[3], sum[2]! / sum[3], sum[3] / count],
				((y + row) * to.width + x + column) * 4,
			);
		}
}

/** Answers the sheet, or what is wrong with the drawing. */
export function sheetFrom(drawing: Buffer): Buffer | string {
	const pixels = readPng(drawing);
	if (!pixels) return "It takes a PNG";
	if (pixels.data[3]! >= FAINT) return "Its background isn't transparent";
	const { owner, found } = parts(pixels);
	const cells = figures(pixels, found);
	const missing = cells.flatMap((row, index) =>
		Array.from(row).every(Boolean) ? [] : [DRAWN[index]!.mood],
	);
	if (missing.length)
		return `Not ${ACROSS} separate figures in a row: ${missing.join(", ")}`;
	const all = cells.flat() as Figure[];
	const scale = Math.min(
		(CELL.width - 2 * PADDING) /
			Math.max(...all.map(({ left, right }) => right - left)),
		(CELL.height - 2 * PADDING) /
			// With the way up of a jump.
			Math.max(
				...cells.map((row) => {
					const drawn = row as Figure[];
					return (
						Math.max(...drawn.map(({ bottom }) => bottom)) -
						Math.min(...drawn.map(({ top }) => top))
					);
				}),
			),
	);
	const width = COLUMNS * CELL.width;
	const height = SHEET_ROWS * CELL.height;
	const sheet = { width, height, data: new Uint8Array(width * height * 4) };
	for (const [index, { rows }] of DRAWN.entries()) {
		const drawn = cells[index] as Figure[];
		const floor = Math.max(...drawn.map(({ bottom }) => bottom));
		for (const [row, frames] of rows)
			for (let frame = 0; frame < frames; frame++) {
				const figure = drawn[Math.floor((frame * ACROSS) / frames)]!;
				const wide = Math.round((figure.right - figure.left) * scale);
				const fromTop = (figure.top - floor) * scale + CELL.height - PADDING;
				draw(
					pixels,
					owner,
					figure,
					scale,
					sheet,
					frame * CELL.width + Math.round((CELL.width - wide) / 2),
					row * CELL.height + Math.max(0, Math.floor(fromTop)),
				);
			}
	}
	return writePng(sheet);
}
