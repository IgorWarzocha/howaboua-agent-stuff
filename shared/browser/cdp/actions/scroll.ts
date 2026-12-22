import type { ElementRefs } from "../refs.ts";
import { evaluate } from "../evaluate.ts";
import { asRecord, type CdpConnection } from "../types.ts";
import { callOn, type ElementTarget, withElement } from "./element.ts";

export const SCROLL_DIRECTIONS = ["down", "up", "top", "bottom"] as const;
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number];

export function scrollTo(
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
			await callOn(
				cdp,
				element,
				"function() { this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); }",
				[],
				signal,
			);
			return "Scrolled to " + element.label;
		},
		signal,
	);
}

/** Scrolls whatever fills the middle of the page: the document, or an app's own pane. */
export async function scroll(
	cdp: CdpConnection,
	page: string,
	direction: ScrollDirection,
	signal?: AbortSignal,
): Promise<string> {
	const position = asRecord(
		await evaluate(
			cdp,
			page,
			`(() => {
				const direction = ${JSON.stringify(direction)};
				const main = document.scrollingElement || document.documentElement;
				let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
				while (el && el !== main && !(el.scrollHeight > el.clientHeight + 1 &&
					/auto|scroll|overlay/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
				el ||= main;
				const before = el.scrollTop, step = el.clientHeight * 0.85;
				el.scrollTo({ behavior: 'instant', top: direction === 'top' ? 0
					: direction === 'bottom' ? el.scrollHeight
					: before + (direction === 'down' ? step : -step) });
				const end = el.scrollHeight - el.clientHeight;
				return { moved: el.scrollTop !== before, at: end > 0 ? Math.round(100 * el.scrollTop / end) : 100 };
			})()`,
			signal,
		),
		"scroll position",
	);
	return position["moved"] === true
		? `Scrolled; now ${position["at"]}% down`
		: `Already at the ${direction === "up" || direction === "top" ? "top" : "bottom"}`;
}
