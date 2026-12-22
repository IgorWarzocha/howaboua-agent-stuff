import { writeFileSync } from "node:fs";
import { executeBrowserOperation } from "../shared/browser/execute-operation.js";
import type { BrowserCdpSession } from "../cdp/session.js";
import { getDisplayPrefixLength } from "../cdp/discovery.js";
import {
	discardCachedResult,
	limitedText,
	readCachedResult,
	screenshotPath,
} from "./artifacts.js";

import { startBrowser } from "./launcher.js";
import type { BrowserOperation } from "../shared/browser/operation.js";

export class BrowserOperationExecutor {
	private readonly cdp: BrowserCdpSession;

	constructor(cdp: BrowserCdpSession) {
		this.cdp = cdp;
	}

	async execute(
		operation: BrowserOperation,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>> {
		return executeBrowserOperation<Record<string, unknown>>(
			operation,
			{
				start: () => startBrowser(signal),
				stop: async (ref) => {
					await this.cdp.stop(ref);
					return ref ?? "all tab daemons";
				},
				list: async () => {
					const pages = await this.cdp.pages(signal);
					const length = getDisplayPrefixLength(pages.map((p) => p.targetId));
					return pages.map((page) => ({
						ref_id: page.targetId.slice(0, length),
						title: page.title,
						url: page.url,
						owned: page.owned === true,
					}));
				},
				open: async (url) => ({
					ref_id: (await this.cdp.open(url, signal)).refId,
					url,
					owned: true,
				}),
				show: (ref) => this.cdp.show(ref, signal),
				close: (ref) => this.cdp.closeTab(ref, signal),
				withTab: (op, run) =>
					this.cdp.withTab(
						op.ref_id,
						signal,
						run,
						op.action === "screenshot" ? "foreground" : "background",
					),
				output: (value) => value,
				text: (ref_id, key, value) => limitedText({ ref_id }, key, value),
				read: (handle, offset) => readCachedResult({ handle, offset }),
				discard: discardCachedResult,
				format: "png",
				screenshot: async (ref_id, op, capture) => {
					const file = await screenshotPath(op);
					writeFileSync(file, Buffer.from(capture.data, "base64"));
					return {
						ref_id,
						...(op.id === undefined ? {} : { id: op.id }),
						...(op.selector ? { selector: op.selector } : {}),
						file,
						dpr: capture.dpr,
						coordinates: "CSS pixels; screenshot pixels / DPR",
					};
				},
			},
			signal,
		);
	}
}
