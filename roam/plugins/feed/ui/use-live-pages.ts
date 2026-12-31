import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "../contract.ts";
import { comparePostOrder } from "../server/parse.ts";
import { useFeed, useFeedRevision } from "./context.tsx";

type Row = { id: string; createdAt: number };
type Page<T, Meta> = {
	meta?: Meta;
	items: readonly T[];
	nextCursor: string | null;
};
export type ReadPage<T, Meta = undefined> = (
	args: { before?: string; limit: number },
	ctx: Context,
) => Promise<Page<T, Meta>>;

// Re-read the loaded range: a cached suffix could contain expired
// notifications or posts the viewer can no longer read.
async function refreshWindow<T extends Row, Meta>(
	read: ReadPage<T, Meta>,
	ctx: Context,
	previous: Page<T, Meta> | undefined,
	current: () => boolean,
): Promise<Page<T, Meta> | undefined> {
	const through = previous?.items.at(-1);
	if (!previous || !through) return read({ limit: DEFAULT_PAGE_LIMIT }, ctx);

	const items: T[] = [];
	const limit = Math.min(
		MAX_PAGE_LIMIT,
		Math.max(DEFAULT_PAGE_LIMIT, previous.items.length),
	);
	let before: string | null = null;
	let page: Page<T, Meta>;
	do {
		page = await read(before ? { before, limit } : { limit }, ctx);
		if (!current()) return;
		// Even if the boundary row vanished, its cursor still separates the ranges.
		const end = page.items.findIndex(
			(row) => comparePostOrder(row, through) > 0,
		);
		if (
			previous.nextCursor &&
			end >= 0 &&
			items.length + end >= DEFAULT_PAGE_LIMIT
		) {
			return {
				...page,
				items: [...items, ...page.items.slice(0, end)],
				nextCursor: previous.nextCursor,
			};
		}
		items.push(...page.items);
		before = page.nextCursor;
	} while (
		before &&
		items.length &&
		comparePostOrder(items[items.length - 1]!, through) < 0
	);
	return { ...page, items };
}

export function useLivePages<T extends Row, Meta = undefined>(
	read: ReadPage<T, Meta>,
	refreshVersion?: number,
) {
	const { apiHeld } = useFeed();
	const revision = useFeedRevision();
	const { overlap, pending, error } = useAction(apiHeld);
	const [page, setPage] = useState<Page<T, Meta>>();
	const loaded = useRef<Page<T, Meta> | undefined>(undefined);
	const generation = useRef(0);
	const extending = useRef(false);

	const fetchPage = useCallback(
		async (more: boolean) => {
			const request = ++generation.current;
			const current = () => request === generation.current;
			if (more) extending.current = true;
			const result = await overlap(async (ctx) => {
				const base = more
					? loaded.current
					: await refreshWindow(read, ctx, loaded.current, current);
				// A revision can overtake Load more. Finish the click against the fresh cursor.
				if (!current() || !extending.current || !base?.nextCursor) return base;
				const next = await read(
					{ before: base.nextCursor, limit: DEFAULT_PAGE_LIMIT },
					ctx,
				);
				return {
					...next,
					items: [...base.items, ...next.items],
				};
			});
			if (!current()) return;
			extending.current = false;
			if (result.kind !== "done" || !result.value) return;
			loaded.current = result.value;
			setPage(result.value);
		},
		[read, overlap],
	);

	useEffect(() => {
		void fetchPage(false);
	}, [fetchPage, revision, refreshVersion]);

	return { page, pending, error, loadMore: () => fetchPage(true) };
}
