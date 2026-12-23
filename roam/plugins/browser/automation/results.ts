import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { ScreenshotCapture } from "../shared/cdp/actions/screenshot.ts";
import type { BrowserOperation } from "../shared/browser/operation.ts";

import {
	chunkForJson,
	resultPage,
	TEXT_BUDGET_BYTES,
} from "../shared/browser/result-paging.ts";
const CACHE_BYTES = 8_000_000;

function result(text: string) {
	return {
		output: [{ type: "text" as const, text }],
		structuredOutput: JSON.parse(text) as JsonValue,
	};
}

export function screenshot(
	ref_id: string,
	{ id, selector }: Extract<BrowserOperation, { action: "screenshot" }>,
	{ data, dpr, width, height }: ScreenshotCapture,
) {
	if (data.length > 8_000_000)
		throw new Error("Screenshot exceeds 6 MB; select a smaller element");
	const mimeType = "image/jpeg";
	const metadata = {
		ref_id,
		...(id !== undefined && { id }),
		...(selector && { selector }),
		coordinates: "CSS pixels; screenshot pixels / DPR",
		dpr,
		...(width !== undefined && { width }),
		...(height !== undefined && { height }),
		mimeType,
		bytes: Buffer.byteLength(data, "base64"),
	};
	return {
		output: [
			{ type: "text" as const, text: JSON.stringify(metadata) },
			{ type: "image" as const, data, mimeType },
		],
		structuredOutput: {
			...metadata,
			image_url: "data:image/jpeg;base64," + data,
		},
	};
}

export class Results {
	readonly #saved = new Map<string, string>();
	#bytes = 0;

	output(value: object) {
		const text = JSON.stringify(value);
		const size = Buffer.byteLength(text);
		if (size <= TEXT_BUDGET_BYTES) return result(text);
		if (size > CACHE_BYTES)
			throw new Error(
				"Result exceeds 8 MB; narrow the query. The operation already ran.",
			);
		while (this.#bytes + size > CACHE_BYTES) {
			const oldest = this.#saved.keys().next().value;
			if (!oldest) break;
			this.discard(oldest);
		}
		const handle = crypto.randomUUID();
		this.#saved.set(handle, text);
		this.#bytes += size;
		return this.read(handle, 0);
	}

	read(handle: string, offset: number) {
		const value = this.#saved.get(handle);
		if (value === undefined)
			throw new Error("Unknown or expired result handle");
		if (offset > value.length) throw new Error("Offset exceeds result length");
		const page = chunkForJson(value, offset, TEXT_BUDGET_BYTES - 512);
		return result(
			JSON.stringify(
				resultPage(handle, offset, { ...page, length: value.length }, "json"),
			),
		);
	}

	discard(handle: string) {
		const value = this.#saved.get(handle);
		if (value !== undefined) {
			this.#bytes -= Buffer.byteLength(value);
			this.#saved.delete(handle);
		}
		return result(JSON.stringify({ discarded: handle }));
	}
}
