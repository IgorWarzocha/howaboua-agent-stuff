import { evaluate } from "./evaluate.ts";
import { frameOwner, listFrames } from "./frames.ts";
import type { ElementRefs } from "./refs.ts";
import type { Snapshot } from "./snapshot-contract.ts";
import { type DomFacts, renderSnapshotTree } from "./snapshot-tree.ts";
import { sleep } from "./timing.ts";
import { asRecord, type CdpConnection } from "./types.ts";

const INLINE = /^(?:inline|contents$|none$|ruby)/;
const LOADING_MS = 5_000;
const EMPTY_MS = 2_000;
const ARRIVAL_MS = 15_000;

/** Facts for every document in one session, frames included. */
async function domFacts(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
): Promise<DomFacts> {
	const clickable = new Set<number>();
	const block = new Set<number>();
	const apart = new Set<number>();
	const snapshot = asRecord(
		await cdp.send(
			"DOMSnapshot.captureSnapshot",
			{ computedStyles: ["display", "cursor"] },
			sessionId,
			signal,
		),
		"DOM snapshot",
	);
	const strings = snapshot["strings"] as string[];
	const documents = snapshot["documents"] as {
		nodes: {
			backendNodeId: number[];
			parentIndex: number[];
			isClickable?: { index: number[] };
		};
		layout: { nodeIndex: number[]; styles: number[][] };
	}[];
	for (const { nodes, layout } of documents) {
		const pointer = new Set<number>();
		for (const [at, node] of layout.nodeIndex.entries()) {
			const [display, cursor] = layout.styles[at] ?? [];
			const id = nodes.backendNodeId[node];
			if (display === undefined || id === undefined) continue;
			const drawn = strings[display] ?? "inline";
			if (/^inline-/.test(drawn)) apart.add(id);
			else if (!INLINE.test(drawn)) block.add(id);
			if (cursor !== undefined && strings[cursor] === "pointer")
				pointer.add(node);
		}
		const mark = (node: number) => {
			const id = nodes.backendNodeId[node];
			if (id !== undefined) clickable.add(id);
		};
		// The cursor is inherited. Only the element that sets it is the button.
		for (const node of pointer)
			if (!pointer.has(nodes.parentIndex[node] ?? -1)) mark(node);
		for (const node of nodes.isClickable?.index ?? []) mark(node);
	}
	return { clickable, block, apart };
}

async function renderFrames(
	cdp: CdpConnection,
	sessionId: string,
	refs: ElementRefs,
	signal?: AbortSignal,
): Promise<string[]> {
	const frames = await listFrames(cdp, sessionId, signal);
	const facts = new Map<string, Promise<DomFacts>>();
	const factsOf = (session: string) => {
		let known = facts.get(session);
		if (!known) facts.set(session, (known = domFacts(cdp, session, signal)));
		return known;
	};
	// Read everything first, so numbers follow the order on the page.
	const read = await Promise.all(
		frames.map(async (frame) => {
			try {
				const [tree, known, owner] = await Promise.all([
					cdp.send(
						"Accessibility.getFullAXTree",
						{ frameId: frame.frameId },
						frame.sessionId,
						signal,
					),
					factsOf(frame.sessionId),
					frame.parent && frameOwner(cdp, frame, signal),
				]);
				const nodes = asRecord(tree, "Accessibility response")["nodes"];
				if (!Array.isArray(nodes))
					throw new Error("Accessibility response has no nodes");
				return { frame, nodes, facts: known, owner };
			} catch (error) {
				signal?.throwIfAborted();
				if (!frame.parent) throw error;
				// The frame went away or isn't displayed.
				return undefined;
			}
		}),
	);
	const numbers = new Set<number>();
	const render = ({
		frame,
		nodes,
		facts,
	}: NonNullable<(typeof read)[number]>): string[] =>
		renderSnapshotTree(nodes, {
			facts,
			url: frame.url,
			number: (backendNodeId) => {
				const id = refs.id({ backendNodeId, loaderId: frame.loaderId });
				numbers.add(id);
				return id;
			},
			embedded: (backendNodeId) => {
				const inside = read.find(
					(one) => one?.owner === backendNodeId && one.frame.parent === frame,
				);
				const lines = inside && render(inside);
				return lines?.length ? lines : undefined;
			},
		});
	const [page] = read;
	if (!page) throw new Error("The tab has no page");
	const lines = render(page);
	refs.keep(numbers);
	return lines;
}

async function pageState(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
) {
	const state = asRecord(
		await evaluate(
			cdp,
			sessionId,
			"({title: document.title, url: location.href, ready: document.readyState})",
			signal,
		),
		"page state",
	);
	return {
		title: String(state["title"] ?? ""),
		url: String(state["url"] ?? ""),
		ready: state["ready"],
	};
}

/** A new tab stays blank until its page answers, though Chrome knows where it is going. */
async function onItsWay(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
): Promise<boolean> {
	try {
		const { targetInfo } = asRecord(
			await cdp.send("Target.getTargetInfo", {}, sessionId, signal),
		);
		return asRecord(targetInfo)["url"] !== "about:blank";
	} catch {
		signal?.throwIfAborted();
		return false;
	}
}

/** Reads the whole page. A page that only just opened gets a moment to show something. */
export async function readPage(
	cdp: CdpConnection,
	sessionId: string,
	refs: ElementRefs,
	signal?: AbortSignal,
): Promise<Snapshot> {
	const started = Date.now();
	let page = await pageState(cdp, sessionId, signal);
	while (
		page.url === "about:blank" &&
		Date.now() - started < ARRIVAL_MS &&
		(await onItsWay(cdp, sessionId, signal))
	) {
		await sleep(100, signal);
		page = await pageState(cdp, sessionId, signal);
	}
	const arrived = Date.now();
	while (page.ready === "loading" && Date.now() - arrived < LOADING_MS) {
		await sleep(100, signal);
		page = await pageState(cdp, sessionId, signal);
	}
	let lines = await renderFrames(cdp, sessionId, refs, signal);
	const empty = Date.now();
	while (
		!lines.length &&
		page.url !== "about:blank" &&
		Date.now() - empty < EMPTY_MS
	) {
		await sleep(200, signal);
		page = await pageState(cdp, sessionId, signal);
		lines = await renderFrames(cdp, sessionId, refs, signal);
	}
	refs.lines = lines;
	return { title: page.title, url: page.url, lines };
}
