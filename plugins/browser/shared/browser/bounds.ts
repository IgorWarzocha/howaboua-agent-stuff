import { chunkForJson, TEXT_BUDGET_BYTES } from "./result-paging.ts";
import {
	positiveInteger,
	type Snapshot,
	SNAPSHOT_LIMITS,
	type SnapshotResponseLength,
} from "../cdp/snapshot-contract.ts";

const OUTPUT_BUDGET_BYTES = TEXT_BUDGET_BYTES - 512;
const SNAPSHOT_TITLE_BYTES = 1_000;
const SNAPSHOT_URL_BYTES = 8_000;

function byteLength(value: unknown): number {
	return Buffer.byteLength(JSON.stringify(value));
}

function truncateField(value: string, maxBytes: number): string {
	return chunkForJson(value, 0, maxBytes + 2).text;
}

export interface ListedTab {
	ref_id: string;
	title: string;
	url: string;
	owned: boolean;
}

export function boundTabs(
	pages: ListedTab[],
	query: string | undefined,
	offset: number,
	ownedOnly = false,
): Record<string, unknown> {
	let filtered = ownedOnly
		? pages.filter((page) => page.owned === true)
		: pages;
	if (query) {
		const normalized = query.toLowerCase();
		filtered = filtered.filter((page) =>
			`${page.title}\n${page.url}`.toLowerCase().includes(normalized),
		);
	}
	if (offset > filtered.length) {
		throw new Error(`offset ${offset} exceeds tab count ${filtered.length}`);
	}
	const tabs: ListedTab[] = [];
	let bytes = 0;
	for (const page of filtered.slice(offset, offset + 50)) {
		const compact = {
			ref_id: page.ref_id,
			title: truncateField(page.title, 500),
			url: truncateField(page.url, SNAPSHOT_URL_BYTES),
			owned: page.owned,
		};
		bytes += byteLength(compact) + 1;
		if (bytes > OUTPUT_BUDGET_BYTES) break;
		tabs.push(compact);
	}
	const remaining = filtered.length - offset - tabs.length;
	return {
		offset,
		tabs,
		...(remaining > 0
			? {
					truncated: true,
					omitted_tabs: remaining,
					next_offset: offset + tabs.length,
				}
			: {}),
	};
}

/** The page as text, from `lineno` on. With a pattern, only lines that match it, each with its number. */
export function boundSnapshot(
	refId: string,
	{ title, url, lines }: Snapshot,
	options: {
		lineno: number;
		response_length: SnapshotResponseLength;
		pattern?: string | undefined;
	},
): Record<string, unknown> {
	const from = positiveInteger(options.lineno, "lineno");
	const pattern = options.pattern?.toLowerCase();
	const base = {
		ref_id: refId,
		title: truncateField(title, SNAPSHOT_TITLE_BYTES),
		url: truncateField(url, SNAPSHOT_URL_BYTES),
	};
	const shown: string[] = [];
	let bytes = byteLength({ ...base, content: "", total_lines: 0 });
	let next: number | undefined;
	for (let at = from - 1; at < lines.length; at++) {
		const line = lines[at] ?? "";
		if (pattern && !line.toLowerCase().includes(pattern)) continue;
		const text = pattern ? at + 1 + ": " + line : line;
		// Quotes around it stand in for the line break.
		bytes += byteLength(text);
		if (
			shown.length === SNAPSHOT_LIMITS[options.response_length] ||
			(bytes > OUTPUT_BUDGET_BYTES && shown.length)
		) {
			next = at + 1;
			break;
		}
		shown.push(text);
	}
	return {
		...base,
		...(from > 1 && { lineno: from }),
		content:
			shown.join("\n") ||
			(pattern ? "No matches" : lines.length ? "" : "The page shows no text"),
		...(next !== undefined && { next_lineno: next, total_lines: lines.length }),
	};
}
