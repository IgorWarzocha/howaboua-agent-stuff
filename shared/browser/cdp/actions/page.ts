import { NAVIGATION_TIMEOUT_MS, sleep } from "../timing.ts";
import { evaluate, evaluateText } from "../evaluate.ts";
import type { ElementRefs } from "../refs.ts";
import { asRecord, type CdpConnection } from "../types.ts";
import { assertHttpUrl } from "../url.ts";
import { click } from "./click.ts";
import { callOn, type ElementTarget, withElement } from "./element.ts";

export async function html(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget | undefined,
	signal?: AbortSignal,
): Promise<string> {
	if (!target)
		return evaluateText(
			cdp,
			page,
			"document.documentElement.outerHTML",
			signal,
		);
	return withElement(
		cdp,
		page,
		refs,
		target,
		async (element) =>
			String(
				await callOn(
					cdp,
					element,
					"function() { return this.outerHTML; }",
					[],
					signal,
				),
			),
		signal,
	);
}

export const HISTORY_MOVES = ["back", "forward", "reload"] as const;
export type HistoryMove = (typeof HISTORY_MOVES)[number];

/** Runs `start` and waits until its document can be read. Images may still be loading. */
async function untilReadable(
	cdp: CdpConnection,
	page: string,
	start: () => Promise<unknown>,
	signal?: AbortSignal,
) {
	const readable = cdp.waitForEvent(
		"Page.domContentEventFired",
		NAVIGATION_TIMEOUT_MS,
		signal,
		page,
	);
	try {
		const { errorText, loaderId } = asRecord(
			(await start()) ?? {},
			"navigation response",
		);
		if (typeof errorText === "string") throw new Error(errorText);
		return { loaded: loaderId !== undefined, readable };
	} catch (error) {
		readable.cancel();
		throw error;
	}
}

export async function navigate(
	cdp: CdpConnection,
	page: string,
	url: string,
	signal?: AbortSignal,
): Promise<string> {
	assertHttpUrl(url);
	const { loaded, readable } = await untilReadable(
		cdp,
		page,
		() => cdp.send("Page.navigate", { url }, page, signal),
		signal,
	);
	// A link within the page loads nothing.
	if (loaded) await readable.promise;
	else readable.cancel();
	return "Opened " + url;
}

export async function moveInHistory(
	cdp: CdpConnection,
	page: string,
	move: HistoryMove,
	signal?: AbortSignal,
): Promise<string> {
	if (move === "reload") {
		const { readable } = await untilReadable(
			cdp,
			page,
			() => cdp.send("Page.reload", {}, page, signal),
			signal,
		);
		await readable.promise;
		return "Reloaded";
	}
	const history = async () => {
		const { currentIndex, entries } = asRecord(
			await cdp.send("Page.getNavigationHistory", {}, page, signal),
			"navigation history",
		);
		return {
			at: Number(currentIndex),
			ids: Array.isArray(entries)
				? entries.map((entry) => asRecord(entry)["id"])
				: [],
		};
	};
	const { at, ids } = await history();
	const entryId = ids[at + (move === "back" ? -1 : 1)];
	if (entryId === undefined)
		throw new Error("There is no page to go " + move + " to");
	await cdp.send("Page.navigateToHistoryEntry", { entryId }, page, signal);
	// A page restored from memory fires no load events.
	const deadline = Date.now() + NAVIGATION_TIMEOUT_MS;
	while (Date.now() < deadline) {
		const now = await history();
		if (now.ids[now.at] === entryId) {
			try {
				if (
					(await evaluate(cdp, page, "document.readyState", signal)) !==
					"loading"
				)
					return "Went " + move;
			} catch {
				// The document is being replaced.
				signal?.throwIfAborted();
			}
		}
		await sleep(50, signal);
	}
	throw new Error("The page took too long to go " + move);
}

export async function networkEntries(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
): Promise<string> {
	const value = await evaluate(
		cdp,
		sessionId,
		`performance.getEntriesByType('resource').map(e => ({
			name: e.name.substring(0, 120),
			type: e.initiatorType,
			duration: Math.round(e.duration),
			size: e.transferSize
		}))`,
		signal,
	);
	if (!Array.isArray(value)) {
		throw new Error("Browser resource timing is not an array");
	}
	return value
		.map((entry) => {
			const record = asRecord(entry, "resource timing entry");
			const duration =
				typeof record["duration"] === "number" ? record["duration"] : 0;
			const size =
				typeof record["size"] === "number" ? String(record["size"]) : "?";
			const type = typeof record["type"] === "string" ? record["type"] : "";
			const name = typeof record["name"] === "string" ? record["name"] : "";
			return `${String(duration).padStart(5)}ms  ${size.padStart(8)}B  ${type.padEnd(8)}  ${name}`;
		})
		.join("\n");
}

export async function loadAll(
	cdp: CdpConnection,
	sessionId: string,
	refs: ElementRefs,
	selector: string,
	intervalMs = 1_500,
	signal?: AbortSignal,
): Promise<string> {
	let clicks = 0;
	const deadline = Date.now() + 5 * 60 * 1_000;
	while (Date.now() < deadline) {
		const exists = await evaluate(
			cdp,
			sessionId,
			`!!document.querySelector(${JSON.stringify(selector)})`,
			signal,
		);
		if (exists !== true) {
			return `Clicked "${selector}" ${clicks} time(s) until it disappeared`;
		}
		await click(cdp, sessionId, refs, { selector }, signal);
		clicks++;
		await sleep(intervalMs, signal);
	}
	return `Clicked "${selector}" ${clicks} time(s); stopped at the five-minute deadline while it was still present`;
}

export async function rawCommand(
	cdp: CdpConnection,
	sessionId: string,
	method: string,
	params: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<string> {
	if (!method) {
		throw new Error('CDP method required, for example "DOM.getDocument"');
	}
	const result = await cdp.send(method, params, sessionId, signal);
	return JSON.stringify(result, null, 2);
}
