import { chunkForJson, TEXT_BUDGET_BYTES } from "./result-paging.ts";
import type {
	SnapshotElement,
	SnapshotResult,
} from "../cdp/snapshot-contract.ts";

const OUTPUT_BUDGET_BYTES = TEXT_BUDGET_BYTES - 512;
const SNAPSHOT_TITLE_BYTES = 1_000;
const SNAPSHOT_URL_BYTES = 8_000;
const SNAPSHOT_PATTERN_BYTES = 2_000;
const SNAPSHOT_ELEMENT_NAME_BYTES = 2_000;
const SNAPSHOT_ELEMENT_VALUE_BYTES = 4_000;

function byteLength(value: unknown): number {
	return Buffer.byteLength(JSON.stringify(value));
}

function truncateField(value: string, maxBytes: number): string {
	return chunkForJson(value, 0, maxBytes + 2).text;
}

function boundedElement(element: SnapshotElement): SnapshotElement {
	const { href, ...rest } = element;
	let value = element.value;
	if (typeof value === "string") {
		value = truncateField(value, SNAPSHOT_ELEMENT_VALUE_BYTES);
	} else if (value !== undefined) {
		const serialized = JSON.stringify(value);
		if (serialized && byteLength(serialized) > SNAPSHOT_ELEMENT_VALUE_BYTES) {
			value = truncateField(serialized, SNAPSHOT_ELEMENT_VALUE_BYTES);
		}
	}
	return {
		...rest,
		...(href === undefined
			? {}
			: byteLength(href) > SNAPSHOT_URL_BYTES
				? { href_omitted: true as const }
				: { href }),
		role: truncateField(element.role, 128),
		...(element.name === undefined
			? {}
			: { name: truncateField(element.name, SNAPSHOT_ELEMENT_NAME_BYTES) }),
		...(value === undefined ? {} : { value }),
	};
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

export function boundSnapshot(page: SnapshotResult): Record<string, unknown> {
	const base = {
		ref_id:
			page.ref_id === undefined ? undefined : truncateField(page.ref_id, 512),
		title: truncateField(page.title, SNAPSHOT_TITLE_BYTES),
		url: truncateField(page.url, SNAPSHOT_URL_BYTES),
		lineno: page.lineno,
		...(page.pattern
			? { pattern: truncateField(page.pattern, SNAPSHOT_PATTERN_BYTES) }
			: {}),
	};
	const elements = new Map<number, SnapshotElement>(
		page.elements.map((element) => [element.id, boundedElement(element)]),
	);
	const content: SnapshotResult["content"] = [];
	const includedElements: SnapshotElement[] = [];
	const includedIds = new Set<number>();
	let bytes = byteLength({ ...base, content, elements: includedElements });
	for (const line of page.content) {
		const id = line.element_id;
		const element =
			id === undefined || includedIds.has(id) ? undefined : elements.get(id);
		const size = byteLength(line) + 1 + (element ? byteLength(element) + 1 : 0);
		if (bytes + size > OUTPUT_BUDGET_BYTES && content.length) break;
		content.push(line);
		bytes += byteLength(line) + 1;
		if (element) {
			// Even an oversized first element must advance the cursor. Keep its ID.
			const included =
				bytes + byteLength(element) + 1 > OUTPUT_BUDGET_BYTES
					? { id: element.id, role: element.role }
					: element;
			includedElements.push(included);
			includedIds.add(element.id);
			bytes += byteLength(included) + 1;
		}
	}
	const omitted = content.length < page.content.length;
	return {
		...base,
		content,
		elements: includedElements,
		...(omitted || page.next_lineno
			? {
					truncated: true,
					next_lineno: omitted
						? page.lineno + content.length
						: page.next_lineno,
				}
			: {}),
	};
}
