import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "../contract.ts";
import { comparePostOrder } from "../server/parse.ts";
import { useFeed, useFeedRevision } from "./context.tsx";

type Row = { id: string; createdAt: number };
type Page<T> = { items: readonly T[]; nextCursor: string | null };
export type ReadPage<T> = (
	args: { before?: string; limit: number },
	ctx: Context,
) => Promise<Page<T>>;

// Re-read the loaded range: a cached suffix could contain expired
// notifications or posts the viewer can no longer read.
async function refreshWindow<T extends Row>(
	read: ReadPage<T>,
	ctx: Context,
	previous: Page<T> | undefined,
	current: () => boolean,
): Promise<Page<T> | undefined> {
	const through = previous?.items.at(-1);
	if (!previous || !through) return read({ limit: DEFAULT_PAGE_LIMIT }, ctx);

	const items: T[] = [];
	const limit = Math.min(
		MAX_PAGE_LIMIT,
		Math.max(DEFAULT_PAGE_LIMIT, previous.items.length),
	);
	let before: string | null = null;
	do {
		const page: Page<T> = await read(
			before ? { before, limit } : { limit },
			ctx,
		);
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
	return { items, nextCursor: before };
}

export function useLivePages<T extends Row>(
	read: ReadPage<T>,
	refreshVersion?: number,
) {
	const { apiHeld } = useFeed();
	const revision = useFeedRevision();
	const { overlap, pending, error } = useAction(apiHeld);
	const [page, setPage] = useState<Page<T>>();
	const loaded = useRef<Page<T> | undefined>(undefined);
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
					items: [...base.items, ...next.items],
					nextCursor: next.nextCursor,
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
