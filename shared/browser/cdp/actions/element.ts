import { type Frame, frameOwner, listFrames } from "../frames.ts";
import type { ElementRefs } from "../refs.ts";
import { sleep } from "../timing.ts";
import { asRecord, type CdpConnection } from "../types.ts";

/** An element by its number from the last read, or by a CSS selector in the page. */
export type ElementTarget =
	| { id: number; selector?: undefined }
	| { selector: string; id?: undefined };

/** An element while an action holds on to it. */
export interface Element {
	/** The session that can see inside its document. */
	sessionId: string;
	objectId: string;
	/** Set when it is inside an embedded frame. */
	frame?: Frame | undefined;
	label: string;
}

export interface Point {
	x: number;
	y: number;
}

/** Calls `declaration` with the element as `this`. */
export async function callOn(
	cdp: CdpConnection,
	{ sessionId, objectId }: Pick<Element, "sessionId" | "objectId">,
	declaration: string,
	args: unknown[] = [],
	signal?: AbortSignal,
): Promise<unknown> {
	const response = asRecord(
		await cdp.send(
			"Runtime.callFunctionOn",
			{
				objectId,
				functionDeclaration: declaration,
				arguments: args.map((value) => ({ value })),
				returnByValue: true,
			},
			sessionId,
			signal,
		),
		"element response",
	);
	if (response["exceptionDetails"]) {
		const details = asRecord(response["exceptionDetails"]);
		const { description } = asRecord(details["exception"] ?? {});
		throw new Error(
			typeof description === "string"
				? (description.split("\n")[0] ?? "").replace(/^Error: /, "")
				: "The page refused the action; run open to inspect the element",
		);
	}
	return asRecord(response["result"], "element result")["value"];
}

async function resolve(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	signal?: AbortSignal,
): Promise<Element> {
	if (target.selector !== undefined) {
		const { selector } = target;
		const response = asRecord(
			await cdp.send(
				"Runtime.evaluate",
				{
					expression: `(() => {
						const selector = ${JSON.stringify(selector)};
						const matches = document.querySelectorAll(selector);
						if (matches.length === 0) throw new Error('Element not found: ' + selector);
						if (matches.length > 1) throw new Error(
							'Selector matched ' + matches.length + ' elements: ' + selector
						);
						return matches[0];
					})()`,
				},
				page,
				signal,
			),
			"selector response",
		);
		if (response["exceptionDetails"]) {
			const { exception } = asRecord(response["exceptionDetails"]);
			const { description } = asRecord(exception ?? {});
			throw new Error(
				typeof description === "string"
					? (description.split("\n")[0] ?? "").replace(/^Error: /, "")
					: "Could not select " + selector,
			);
		}
		const { objectId } = asRecord(response["result"], "selector result");
		if (typeof objectId !== "string")
			throw new Error("Element is no longer available: " + selector);
		return { sessionId: page, objectId, label: selector };
	}
	const { id, backendNodeId, loaderId } = refs.require(target.id);
	const frame = (await listFrames(cdp, page, signal)).find(
		(frame) => frame.loaderId === loaderId,
	);
	if (!frame)
		throw new Error(
			"The page has changed since you read it; run open again for current elements",
		);
	let object: Record<string, unknown>;
	try {
		object = asRecord(
			asRecord(
				await cdp.send(
					"DOM.resolveNode",
					{ backendNodeId },
					frame.sessionId,
					signal,
				),
			)["object"],
		);
	} catch (error) {
		signal?.throwIfAborted();
		throw new Error(`Element ${id} left the page; run open again`, {
			cause: error,
		});
	}
	return {
		sessionId: frame.sessionId,
		objectId: String(object["objectId"]),
		label: "element " + id,
		...(frame.parent && { frame }),
	};
}

export async function withElement<T>(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	action: (element: Element) => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	const element = await resolve(cdp, page, refs, target, signal);
	try {
		return await action(element);
	} finally {
		await cdp
			.send(
				"Runtime.releaseObject",
				{ objectId: element.objectId },
				element.sessionId,
			)
			.catch(() => undefined);
	}
}

// Runs in the page. A person would aim at whatever is visible: any line of a
// wrapped link, or the label drawn in place of a hidden checkbox.
const FIND_POINT = `function(scroll) {
	const fail = error => ({ ok: false, error });
	if (!this.isConnected) return fail('Element is no longer available; run open again');
	const document = this.ownerDocument, view = document.defaultView;
	if (view.innerWidth <= 0 || view.innerHeight <= 0)
		return fail('Browser viewport is ' + view.innerWidth + 'x' + view.innerHeight + '; restore or resize its window, then retry');
	if (this.matches(':disabled') || this.getAttribute('aria-disabled') === 'true') return fail('Element is disabled');
	if (this.closest('[inert]')) return fail('Element is inert, probably behind a dialog');
	const targets = [this, ...(this.labels || [])];
	const boxes = el => {
		const style = view.getComputedStyle(el);
		if (style.visibility !== 'visible' || style.pointerEvents === 'none') return [];
		if (Number(style.opacity) === 0 && !el.matches('input, select')) return [];
		return [...el.getClientRects()].filter(r => r.width > 0 && r.height > 0);
	};
	const visible = targets.filter(el => boxes(el).length);
	if (!visible.length) return fail('Element is not visible');
	if (scroll) visible[visible.length - 1].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
	const root = this.getRootNode();
	const at = (x, y) => (root.elementFromPoint ? root : document).elementFromPoint(x, y);
	let blocker;
	for (const el of visible) for (const r of boxes(el)) for (const [fx, fy] of [[.5, .5], [.15, .5], [.85, .5], [.5, .15], [.5, .85]]) {
		const x = r.left + r.width * fx, y = r.top + r.height * fy;
		if (x < 0 || y < 0 || x >= view.innerWidth || y >= view.innerHeight) continue;
		const hit = at(x, y);
		if (hit && targets.some(t => t === hit || t.contains(hit)) || hit?.closest?.('label')?.control === this) return { ok: true, x, y };
		blocker ??= hit;
	}
	if (!blocker) return fail('Element is outside the visible page');
	const says = (blocker.innerText || blocker.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
	return fail('Element is covered by <' + blocker.tagName.toLowerCase() + '>' + (says ? ' "' + says + '"' : ''));
}`;

function point(value: unknown): Point {
	const found = asRecord(value, "element position");
	if (found["ok"] !== true)
		throw new Error(String(found["error"] ?? "Element has no clickable area"));
	return { x: Number(found["x"]), y: Number(found["y"]) };
}

/** Moves a point from a frame to the page around it, if nothing there is in the way. */
async function outOfFrame(
	cdp: CdpConnection,
	frame: Frame,
	{ x, y }: Point,
	signal?: AbortSignal,
): Promise<Point> {
	const { parent } = frame;
	if (!parent) return { x, y };
	const { object } = asRecord(
		await cdp.send(
			"DOM.resolveNode",
			{ backendNodeId: await frameOwner(cdp, frame, signal) },
			parent.sessionId,
			signal,
		),
		"frame element",
	);
	const owner = {
		sessionId: parent.sessionId,
		objectId: String(asRecord(object)["objectId"]),
	};
	const outer = point(
		await callOn(
			cdp,
			owner,
			`function(x, y) {
				const r = this.getBoundingClientRect();
				const px = r.left + this.clientLeft + parseFloat(getComputedStyle(this).paddingLeft) + x;
				const py = r.top + this.clientTop + parseFloat(getComputedStyle(this).paddingTop) + y;
				const hit = this.getRootNode().elementFromPoint(px, py);
				return hit === this ? { ok: true, x: px, y: py }
					: { ok: false, error: hit ? 'The frame is covered by <' + hit.tagName.toLowerCase() + '>' : 'The frame is outside the visible page' };
			}`,
			[x, y],
			signal,
		),
	);
	return outOfFrame(cdp, parent, outer, signal);
}

/** Where to click an element, in the page's viewport. Scrolls only when it has to. */
export async function elementPoint(
	cdp: CdpConnection,
	element: Element,
	signal?: AbortSignal,
	scroll: "if-needed" | "never" = "if-needed",
): Promise<Point> {
	const find = async (scrolling: boolean) => {
		const inside = point(
			await callOn(cdp, element, FIND_POINT, [scrolling], signal),
		);
		return element.frame
			? outOfFrame(cdp, element.frame, inside, signal)
			: inside;
	};
	try {
		return await find(false);
	} catch (error) {
		signal?.throwIfAborted();
		if (scroll === "never") throw error;
	}
	await callOn(cdp, element, FIND_POINT, [true], signal);
	await sleep(50, signal);
	return find(false);
}

/** Where a numbered element is right now, for showing it to someone watching. */
export function pointOf(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	id: number,
	signal?: AbortSignal,
): Promise<Point> {
	return withElement(
		cdp,
		page,
		refs,
		{ id },
		(element) => elementPoint(cdp, element, signal, "never"),
		signal,
	);
}
