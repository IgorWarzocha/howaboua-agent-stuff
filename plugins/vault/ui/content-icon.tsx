// The same small line symbols in the tree, quick switcher and canvas graph.
const symbols: Readonly<Record<string, string>> = {
	Canvas: "M3 13l1-4 7-7 3 3-7 7-4 1z M9 4l3 3",
	Image: "M2 2h12v12H2z M2 12l4-4 3 3 2-2 3 3 M10 5h1v1h-1z",
	Widget: "M2 2h5v5H2z M10 2h4v5h-4z M2 10h5v4H2z M10 10h4v4h-4z",
	Audio: "M2 7v2 M5 4v8 M8 2v12 M11 5v6 M14 7v2",
};
const fallback = "M2 3h12v10H2z M2 6h12";

export function ContentIcon({ kind }: { readonly kind: string }) {
	return (
		<svg
			aria-hidden="true"
			width="16"
			height="16"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.45"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={symbols[kind] ?? fallback} />
		</svg>
	);
}

const paths = new Map<string, Path2D>();
export function drawContentIcon(
	ctx: CanvasRenderingContext2D,
	kind: string,
	x: number,
	y: number,
	radius: number,
	color: string,
) {
	const d = symbols[kind] ?? fallback;
	let path = paths.get(d);
	if (!path) {
		path = new Path2D(d);
		paths.set(d, path);
	}
	ctx.save();
	const scale = radius / 11;
	ctx.translate(x - 8 * scale, y - 8 * scale);
	ctx.scale(scale, scale);
	ctx.strokeStyle = color;
	ctx.lineWidth = 1.8;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	ctx.stroke(path);
	ctx.restore();
}
