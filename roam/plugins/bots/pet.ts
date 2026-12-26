// An animated bot: its picture is then a sheet of small drawings, one row per mood, as ChatGPT's and Codex's pets have.
// Every page plays it by what Roam shows about the chat anyway, so no agent spends a word on it.

/** What a bot has as its picture then: this and its sheet's name, which is made from what is in it. */
export const petFace = (name: string) => `pet:${name}`;
export const isPet = (face: string) => /^pet:[a-f0-9]{64}$/.test(face);
export const petName = (face: string) =>
	isPet(face) ? face.slice("pet:".length) : undefined;

export const CELL = { width: 192, height: 208 };
export const COLUMNS = 8;
/** The moods, then sixteen more drawings that look around. Older sheets lack those. */
const HEIGHTS = [9, 11].map((rows) => rows * CELL.height);
export const isSheet = ({ width, height }: { width: number; height: number }) =>
	width === COLUMNS * CELL.width && HEIGHTS.includes(height);

/** Each row with how long its drawings show, in ms, and how often it plays. */
const ROWS = {
	idle: { row: 0, steps: [280, 110, 110, 140, 140, 320], times: "infinite" },
	/** Somebody drags it there. */
	right: {
		row: 1,
		steps: [120, 120, 120, 120, 120, 120, 120, 220],
		times: "infinite",
	},
	left: {
		row: 2,
		steps: [120, 120, 120, 120, 120, 120, 120, 220],
		times: "infinite",
	},
	waving: { row: 3, steps: [140, 140, 140, 280], times: "2" },
	jumping: { row: 4, steps: [140, 140, 140, 140, 280], times: "2" },
	/** Stays as it ends until something else happens. */
	failed: {
		row: 5,
		steps: [140, 140, 140, 140, 140, 140, 140, 240],
		times: "1 forwards",
	},
	waiting: { row: 6, steps: [150, 150, 150, 150, 150, 260], times: "infinite" },
	/** At work. */
	running: { row: 7, steps: [120, 120, 120, 120, 120, 220], times: "infinite" },
	review: { row: 8, steps: [150, 150, 150, 150, 150, 280], times: "2" },
} as const;
export type Mood = keyof typeof ROWS;
const MOODS = Object.keys(ROWS) as Mood[];

const nameOf = (mood: Mood) => `howaboua-pet-${mood}`;
const placeAt = (row: number, column: number) =>
	`calc(var(--pet) * ${-column}) calc(var(--pet) * ${(-row * CELL.height) / CELL.width})`;

const lengthOf = (mood: Mood) =>
	ROWS[mood].steps.reduce<number>((sum, step) => sum + step, 0);
function keyframes(mood: Mood) {
	const { row, steps } = ROWS[mood];
	let at = 0;
	const frames = steps.map((step, column) => {
		const from = ((at / lengthOf(mood)) * 100).toFixed(3);
		at += step;
		return `${from}% { background-position: ${placeAt(row, column)}; }`;
	});
	const last = placeAt(row, steps.length - 1);
	return `@keyframes ${nameOf(mood)} { ${frames.join(" ")} 100% { background-position: ${last}; } }`;
}

export const playing = (mood: Mood) =>
	`animation: ${nameOf(mood)} ${lengthOf(mood)}ms step-end ${ROWS[mood].times};`;
/** One drawing of a sheet, as wide as `--pet`. */
export const drawing = (
	sheet: string,
) => `block-size: calc(var(--pet) * ${CELL.height / CELL.width});
	inline-size: var(--pet);
	background: url("${sheet}") 0 0 / calc(var(--pet) * ${COLUMNS}) auto no-repeat;`;

/** What every page needs once. */
export const MOTION = [
	...MOODS.map(keyframes),
	...MOODS.map((mood) => `[data-pet-mood="${mood}"] { ${playing(mood)} }`),
	"@media (prefers-reduced-motion: reduce) { [data-pet-mood] { animation: none; } }",
].join("\n");

/** The drawing that looks from there to here: sixteen, clockwise from straight up. */
export function lookingAt(x: number, y: number) {
	const turn = Math.round((Math.atan2(x, -y) / (2 * Math.PI)) * 16);
	const index = (turn + 16) % 16;
	return placeAt(9 + Math.floor(index / 8), index % 8);
}
