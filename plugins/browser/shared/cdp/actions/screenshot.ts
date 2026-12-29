import { evaluate } from "../evaluate.ts";
import { frameOrigin } from "../frames.ts";
import type { ElementRefs } from "../refs.ts";
import { asRecord, asString, type CdpConnection } from "../types.ts";
import {
	callOn,
	type Element,
	type ElementTarget,
	withElement,
} from "./element.ts";

export interface ScreenshotCapture {
	data: string;
	dpr: number;
	width?: number | undefined;
	height?: number | undefined;
}

interface Clip {
	x: number;
	y: number;
	width: number;
	height: number;
	scale: number;
}

const PADDING = 10;

async function devicePixelRatio(
	cdp: CdpConnection,
	page: string,
	signal?: AbortSignal,
): Promise<number> {
	try {
		const value = await evaluate(cdp, page, "window.devicePixelRatio", signal);
		if (typeof value === "number" && value > 0) return value;
	} catch {
		// A screenshot still works with the conservative default.
		signal?.throwIfAborted();
	}
	return 1;
}

/** The part of an element that shows in the window, measured from the top of the page. */
async function visibleClip(
	cdp: CdpConnection,
	page: string,
	element: Element,
	signal?: AbortSignal,
): Promise<Clip> {
	const box = asRecord(
		await cdp.send(
			"DOM.getBoxModel",
			{ objectId: element.objectId },
			element.sessionId,
			signal,
		),
		"element box",
	);
	const border = asRecord(box["model"], "element box model")["border"];
	if (!Array.isArray(border)) throw new Error("Element has no box to capture");
	// Boxes are measured from the outermost document in the session.
	let root = element.frame;
	while (root?.parent?.sessionId === element.sessionId) root = root.parent;
	const origin = root ? await frameOrigin(cdp, root, signal) : { x: 0, y: 0 };
	const metrics = asRecord(
		await cdp.send("Page.getLayoutMetrics", {}, page, signal),
		"layout metrics",
	);
	const viewport = asRecord(metrics["cssVisualViewport"], "viewport");
	const side = (axis: "x" | "y") => {
		const at = border
			.filter((_, index) => index % 2 === (axis === "x" ? 0 : 1))
			.map((value) => Number(value) + origin[axis]);
		const size = Number(
			viewport[axis === "x" ? "clientWidth" : "clientHeight"],
		);
		const start = Math.max(0, Math.min(...at) - PADDING);
		const end = Math.min(size, Math.max(...at) + PADDING);
		if (!(end > start)) throw new Error("Element is outside the visible page");
		return {
			start: start + Number(viewport[axis === "x" ? "pageX" : "pageY"]),
			length: end - start,
		};
	};
	const x = side("x");
	const y = side("y");
	return {
		x: x.start,
		y: y.start,
		width: x.length,
		height: y.length,
		scale: 1,
	};
}

/** Captures the window, or one element in it. */
export async function capture(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget | undefined,
	format: "jpeg" | "png",
	signal?: AbortSignal,
): Promise<ScreenshotCapture> {
	const clip =
		target &&
		(await withElement(
			cdp,
			page,
			refs,
			target,
			async (element) => {
				await callOn(
					cdp,
					element,
					"function() { this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); }",
					[],
					signal,
				);
				return visibleClip(cdp, page, element, signal);
			},
			signal,
		));
	const response = asRecord(
		await cdp.send(
			"Page.captureScreenshot",
			{
				format,
				...(format === "jpeg" && { quality: 70 }),
				...(clip && { clip, captureBeyondViewport: false }),
			},
			page,
			signal,
		),
		"screenshot response",
	);
	return {
		data: asString(response["data"], "screenshot data"),
		dpr: await devicePixelRatio(cdp, page, signal),
		...(clip && { width: clip.width, height: clip.height }),
	};
}
