import {
	clickCoordinates,
	clickRef,
	clickSelector,
} from "../cdp/actions/click.ts";
import { evaluateText } from "../cdp/evaluate.ts";
import { fillElement } from "../cdp/actions/fill.ts";
import { pressKey } from "../cdp/actions/key.ts";
import {
	html,
	htmlRef,
	networkEntries,
	navigate,
	loadAll,
	rawCommand,
} from "../cdp/actions/page.ts";
import {
	captureRef,
	captureSelector,
	captureViewport,
	type ScreenshotCapture,
} from "../cdp/actions/screenshot.ts";
import { snapshotData } from "../cdp/snapshot.ts";
import { typeAtFocus, typeRef } from "../cdp/actions/type.ts";
import { waitForCondition } from "../cdp/actions/wait.ts";
import type { CdpConnection, ElementRefs } from "../cdp/types.ts";
import { boundSnapshot, boundTabs, type ListedTab } from "./bounds.ts";
import type { BrowserOperation } from "./operation.ts";

export interface ActiveTab {
	cdp: CdpConnection;
	sessionId: string;
	refId: string;
	elementRefs: ElementRefs;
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
	text(ref: string, key: string, value: string): Promise<T> | T;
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
		async ({ cdp, sessionId: id, elementRefs: refs, refId: ref_id }) => {
			const result = (value: string) =>
				host.output({ ref_id, result: value || "ok" });
			switch (op.action) {
				case "open":
				case "find":
					return host.output(
						boundSnapshot(
							await snapshotData(cdp, id, refs, {
								refId: ref_id,
								lineno: op.lineno,
								responseLength: op.response_length,
								...(op.action === "find" ? { pattern: op.pattern } : {}),
								signal,
							}),
						),
					);
				case "navigate":
					refs.clear();
					return result(await navigate(cdp, id, op.url, signal));
				case "click":
					return result(
						op.id !== undefined
							? await clickRef(cdp, id, refs, op.id, signal)
							: op.selector !== undefined
								? await clickSelector(cdp, id, op.selector, signal)
								: await clickCoordinates(cdp, id, op.x, op.y, signal),
					);
				case "fill":
					return result(await fillElement(cdp, id, refs, op, op.value, signal));
				case "type":
					return result(
						op.id === undefined
							? await typeAtFocus(cdp, id, op.text, signal)
							: await typeRef(cdp, id, refs, op.id, op.text, signal),
					);
				case "press":
					return result(await pressKey(cdp, id, op.key, signal));
				case "wait":
					return result(
						await waitForCondition(cdp, id, op, op.timeout_ms, signal),
					);

				case "evaluate":
					return host.text(
						ref_id,
						"value",
						await evaluateText(cdp, id, op.expression, signal),
					);
				case "network":
					return host.text(
						ref_id,
						"entries",
						await networkEntries(cdp, id, signal),
					);
				case "html":
					return host.text(
						ref_id,
						"html",
						op.id !== undefined
							? await htmlRef(cdp, id, refs, op.id, signal)
							: await html(cdp, id, op.selector, signal),
					);
				case "raw":
					return host.text(
						ref_id,
						"result",
						await rawCommand(cdp, id, op.method, op.params, signal),
					);
				case "load_all":
					return result(
						await loadAll(cdp, id, op.selector, op.interval_ms, signal),
					);
				case "screenshot":
					return host.screenshot(
						ref_id,
						op,
						op.id !== undefined
							? await captureRef(cdp, id, refs, op.id, host.format, signal)
							: op.selector
								? await captureSelector(
										cdp,
										id,
										op.selector,
										host.format,
										signal,
									)
								: await captureViewport(cdp, id, host.format, signal),
					);
			}
		},
	);
}
