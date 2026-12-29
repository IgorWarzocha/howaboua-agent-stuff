import type { ElementRefs } from "../refs.ts";
import { sleep } from "../timing.ts";
import type { CdpConnection } from "../types.ts";
import {
	type Element,
	elementPoint,
	type ElementTarget,
	type Point,
	withElement,
} from "./element.ts";

type Button = "left" | "middle" | "right";

function mouse(
	cdp: CdpConnection,
	page: string,
	type: "mouseMoved" | "mousePressed" | "mouseReleased",
	{ x, y }: Point,
	button: Button | "none",
	signal?: AbortSignal,
): Promise<unknown> {
	return cdp.send(
		"Input.dispatchMouseEvent",
		{ type, x, y, button, clickCount: button === "none" ? 0 : 1, modifiers: 0 },
		page,
		signal,
	);
}

async function pressAndRelease(
	cdp: CdpConnection,
	page: string,
	point: Point,
	button: Button,
	signal?: AbortSignal,
): Promise<void> {
	signal?.throwIfAborted();
	let pressed = true;
	try {
		await mouse(cdp, page, "mousePressed", point, button, signal);
		await sleep(50, signal);
		pressed = false;
		await mouse(cdp, page, "mouseReleased", point, button);
		signal?.throwIfAborted();
	} finally {
		if (pressed)
			await mouse(cdp, page, "mouseReleased", point, button).catch(
				() => undefined,
			);
	}
}

export async function clickElement(
	cdp: CdpConnection,
	page: string,
	element: Element,
	signal?: AbortSignal,
): Promise<void> {
	const first = await elementPoint(cdp, element, signal);
	await mouse(cdp, page, "mouseMoved", first, "none", signal);
	// Hovering can move things, so look again.
	const point = await elementPoint(cdp, element, signal, "never");
	await pressAndRelease(cdp, page, point, "left", signal);
}

export function click(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	signal?: AbortSignal,
): Promise<string> {
	return withElement(
		cdp,
		page,
		refs,
		target,
		async (element) => {
			await clickElement(cdp, page, element, signal);
			return "Clicked " + element.label;
		},
		signal,
	);
}

export async function clickCoordinates(
	cdp: CdpConnection,
	page: string,
	x: number,
	y: number,
	signal?: AbortSignal,
	button: Button = "left",
): Promise<string> {
	if (!Number.isFinite(x) || !Number.isFinite(y))
		throw new Error("x and y must be finite CSS-pixel numbers");
	await mouse(cdp, page, "mouseMoved", { x, y }, "none", signal);
	await pressAndRelease(cdp, page, { x, y }, button, signal);
	return `Clicked at CSS (${x}, ${y})`;
}

/** Leaves the pointer over an element, for menus that open on hover. */
export function hover(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	signal?: AbortSignal,
): Promise<string> {
	return withElement(
		cdp,
		page,
		refs,
		target,
		async (element) => {
			const point = await elementPoint(cdp, element, signal);
			await mouse(cdp, page, "mouseMoved", point, "none", signal);
			return "Pointer is over " + element.label;
		},
		signal,
	);
}
