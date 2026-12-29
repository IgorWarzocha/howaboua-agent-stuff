import { click, clickCoordinates, hover } from "../cdp/actions/click.ts";
import type { ElementTarget } from "../cdp/actions/element.ts";
import { fill } from "../cdp/actions/fill.ts";
import { pressKey } from "../cdp/actions/key.ts";
import {
	html,
	loadAll,
	moveInHistory,
	navigate,
	networkEntries,
	rawCommand,
} from "../cdp/actions/page.ts";
import { capture, type ScreenshotCapture } from "../cdp/actions/screenshot.ts";
import { scroll, scrollTo } from "../cdp/actions/scroll.ts";
import { type } from "../cdp/actions/type.ts";
import { upload } from "../cdp/actions/upload.ts";
import { waitForCondition } from "../cdp/actions/wait.ts";
import {
	answeredDialogs,
	documentOf,
	effectsOf,
	withDialogs,
} from "../cdp/effects.ts";
import { evaluate, evaluateText } from "../cdp/evaluate.ts";
import type { ElementRefs } from "../cdp/refs.ts";
import { readPage } from "../cdp/snapshot.ts";
import { asRecord, type CdpConnection } from "../cdp/types.ts";
import { boundSnapshot, boundTabs, type ListedTab } from "./bounds.ts";
import type { BrowserOperation } from "./operation.ts";

export interface ActiveTab {
	cdp: CdpConnection;
	sessionId: string;
	refId: string;
	elementRefs: ElementRefs;
	/** Dialogs the host answered to make the tab usable again. */
	dialogs?: readonly string[] | undefined;
}
type Screenshot = Extract<BrowserOperation, { action: "screenshot" }>;
type TabOperation = Exclude<
	Extract<BrowserOperation, { ref_id: string }>,
	{ action: "show" | "close" }
>;

// The hosts own session routing, tab visibility and artifact storage. No CDP
// action can bypass the host's tab lock or manual-control check.
interface BrowserHost<T> {
	start(): Promise<string>;
	stop(ref?: string): Promise<string> | string;
	list(query?: string): Promise<ListedTab[]>;
	open(url: string): Promise<{ ref_id: string; url: string; owned: boolean }>;
	show(ref: string): Promise<string>;
	close(ref: string): Promise<string>;
	withTab(op: TabOperation, run: (tab: ActiveTab) => Promise<T>): Promise<T>;
	output(value: Record<string, unknown>): T;
	/** `fields` go with every page of a long `value`. */
	text(
		fields: { ref_id: string; dialogs?: string[] },
		key: string,
		value: string,
	): Promise<T> | T;
	read(handle: string, offset: number): Promise<T> | T;
	discard(handle: string): Promise<T> | T;
	format: "jpeg" | "png";
	screenshot(
		ref: string,
		op: Screenshot,
		capture: ScreenshotCapture,
	): Promise<T> | T;
}

export async function executeBrowserOperation<T>(
	op: BrowserOperation,
	host: BrowserHost<T>,
	signal?: AbortSignal,
): Promise<T> {
	signal?.throwIfAborted();
	switch (op.action) {
		case "start":
			return host.output({ result: await host.start() });
		case "stop":
			return host.output({ stopped: await host.stop(op.ref_id) });
		case "tabs":
			return host.output(
				boundTabs(
					await host.list(op.query),
					op.query,
					op.offset,
					op.owned_only,
				),
			);
		case "open":
			if ("url" in op) return host.output(await host.open(op.url));
			break;
		case "show":
			return host.output({ shown: await host.show(op.ref_id) });
		case "close":
			return host.output({ closed: await host.close(op.ref_id) });
		case "read_result":
			return host.read(op.handle, op.offset);
		case "discard_result":
			return host.discard(op.handle);
	}
	return host.withTab(
		op,
		({ cdp, sessionId: id, elementRefs, refId, dialogs }) =>
			withDialogs(
				cdp,
				id,
				("accept_dialog" in op && op.accept_dialog) || false,
				() =>
					inTab(
						op,
						host,
						{ cdp, id, refs: elementRefs, ref_id: refId },
						signal,
					),
				signal,
				dialogs,
			),
	);
}

const targetOf = (op: {
	id?: number | undefined;
	selector?: string | undefined;
}): ElementTarget | undefined =>
	op.id !== undefined
		? { id: op.id }
		: op.selector
			? { selector: op.selector }
			: undefined;

async function inTab<T>(
	op: TabOperation,
	host: BrowserHost<T>,
	{
		cdp,
		id,
		refs,
		ref_id,
	}: { cdp: CdpConnection; id: string; refs: ElementRefs; ref_id: string },
	signal?: AbortSignal,
): Promise<T> {
	const answered = () => answeredDialogs(cdp, id);
	const text = (key: string, value: string) =>
		host.text({ ref_id, ...answered() }, key, value);
	/** Does something to the page and says what came of it. */
	const act = async (run: () => Promise<string>) => {
		const from = await documentOf(cdp, id, refs, signal);
		const result = await run();
		return host.output({
			ref_id,
			result,
			...(await effectsOf(cdp, id, refs, from, signal)),
		});
	};
	switch (op.action) {
		case "open":
		case "find": {
			if ("url" in op) throw new Error("open expects ref_id here");
			const page = await readPage(cdp, id, refs, signal);
			return host.output({ ...boundSnapshot(ref_id, page, op), ...answered() });
		}
		case "navigate": {
			const result = op.go
				? await moveInHistory(cdp, id, op.go, signal)
				: await navigate(cdp, id, op.url, signal);
			refs.clear();
			const page = asRecord(
				await evaluate(
					cdp,
					id,
					"({ url: location.href, title: document.title })",
					signal,
				),
			);
			return host.output({ ref_id, result, ...page, ...answered() });
		}
		case "click":
			return act(() =>
				op.x !== undefined
					? clickCoordinates(cdp, id, op.x, op.y, signal)
					: click(cdp, id, refs, op, signal),
			);
		case "hover":
			return act(() => hover(cdp, id, refs, op, signal));
		case "scroll":
			return act(() =>
				op.to
					? scroll(cdp, id, op.to, signal)
					: scrollTo(cdp, id, refs, op, signal),
			);
		case "fill":
			return act(() => fill(cdp, id, refs, op, op.value, signal));
		case "upload":
			return act(() => upload(cdp, id, refs, op, op.files, signal));
		case "type":
			return act(() => type(cdp, id, refs, op.id, op.text, signal));
		case "press":
			return act(() => pressKey(cdp, id, op.key, signal));
		case "load_all":
			return act(() =>
				loadAll(cdp, id, refs, op.selector, op.interval_ms, signal),
			);
		case "wait":
			return host.output({
				ref_id,
				result: await waitForCondition(cdp, id, op, op.timeout_ms, signal),
				...answered(),
			});
		case "evaluate":
			return text("value", await evaluateText(cdp, id, op.expression, signal));
		case "network":
			return text("entries", await networkEntries(cdp, id, signal));
		case "html":
			return text("html", await html(cdp, id, refs, targetOf(op), signal));
		case "raw":
			return text(
				"result",
				await rawCommand(cdp, id, op.method, op.params, signal),
			);
		case "screenshot":
			return host.screenshot(
				ref_id,
				op,
				await capture(cdp, id, refs, targetOf(op), host.format, signal),
			);
	}
}
