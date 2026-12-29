import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	ErrorLine,
	useAction,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_PAGE_LIMIT, type Post, type TimelineTab } from "../contract.ts";
import { messages } from "../messages.ts";
import { Composer } from "./composer.tsx";
import { useFeed, useFeedRevision } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import {
	prependPosts,
	reconcileTimeline,
	refreshTimeline,
} from "./reconcile-timeline.ts";
import { FeedHomeTabSlot, type HomeTab } from "./slots.ts";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./feed.module.css";

function isNearTop(node: HTMLElement | null): boolean {
	if (typeof window === "undefined") return true;
	if (window.scrollY > 48) return false;
	let cur = node?.parentElement ?? null;
	while (cur) {
		const style = window.getComputedStyle(cur);
		if (
			(style.overflowY === "auto" || style.overflowY === "scroll") &&
			cur.scrollHeight > cur.clientHeight + 4
		) {
			return cur.scrollTop <= 48;
		}
		cur = cur.parentElement;
	}
	const scroller = document.scrollingElement;
	return !scroller || scroller.scrollTop <= 48;
}

export function HomeView({
	tagFilter,
	workspaceFilter = null,
	showComposer = true,
	onClearTag,
}: {
	readonly tagFilter?: string;
	readonly workspaceFilter?: WorkspaceId | null;
	readonly showComposer?: boolean;
	readonly onClearTag?: () => void;
}) {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, feedVersion } = useFeed();
	const liveRevision = useFeedRevision();
	const {
		overlap: loadOverlap,
		pending: loadPending,
		error: loadError,
	} = useAction(apiHeld);
	const { overlap: syncOverlap } = useAction(apiHeld);

	const [tab, setTab] = usePageSlot(FeedHomeTabSlot, "main");
	const [posts, setPosts] = useState<Post[]>([]);
	const [pendingNew, setPendingNew] = useState<Post[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [initialLoaded, setInitialLoaded] = useState(false);

	const viewRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);
	const reqSeq = useRef(0);
	const syncSeq = useRef(0);
	const loadedRevRef = useRef<number | undefined>(undefined);
	const postsRef = useRef<Post[]>([]);
	// A locally composed post isn't evidence that the intervening posts loaded.
	const loadedHead = useRef<Post | undefined>(undefined);
	postsRef.current = posts;

	const effectiveTab: TimelineTab = tagFilter
		? "tag"
		: workspaceFilter
			? "project"
			: tab;

	const fetchPage = useCallback(
		async (cursor: string | null) => {
			const seq = ++reqSeq.current;
			const res = await loadOverlap((ctx) =>
				api.timeline(
					{
						tab: effectiveTab,
						...(workspaceFilter ? { workspace: workspaceFilter } : {}),
						...(tagFilter ? { tag: tagFilter } : {}),
						...(cursor ? { before: cursor } : {}),
					},
					ctx,
				),
			);
			if (seq !== reqSeq.current || res.kind !== "done") return;
			const page = res.value;
			if (cursor) {
				setPosts((prev) => {
					const seen = new Set(prev.map((p) => p.id));
					return [...prev, ...page.posts.filter((p) => !seen.has(p.id))];
				});
			} else {
				loadedHead.current = page.posts[0];
				setPosts(page.posts);
				setPendingNew([]);
				loadedRevRef.current = liveRevision;
			}
			setNextCursor(page.nextCursor);
			setInitialLoaded(true);
		},
		[api, effectiveTab, liveRevision, loadOverlap, tagFilter, workspaceFilter],
	);

	// Reset and load when the active tab or filter scope changes.
	useEffect(() => {
		syncSeq.current++;
		setInitialLoaded(false);
		setNextCursor(null);
		setPendingNew([]);
		loadedRevRef.current = undefined;
		void fetchPage(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [effectiveTab, tagFilter, workspaceFilter]);

	// Silent in-place refresh when liveRevision or local feedVersion advances.
	const syncLatest = useCallback(async () => {
		const seq = ++syncSeq.current;
		const res = await syncOverlap(async (ctx) => {
			const head = loadedHead.current;
			const page = await refreshTimeline(head, (before) =>
				api.timeline(
					{
						tab: effectiveTab,
						...(workspaceFilter ? { workspace: workspaceFilter } : {}),
						...(tagFilter ? { tag: tagFilter } : {}),
						...(before ? { before } : {}),
					},
					ctx,
				),
			);
			const freshIds = new Set(page.posts.map((p) => p.id));
			const check = new Set<string>();
			for (const post of postsRef.current) {
				if (freshIds.has(post.id)) continue;
				check.add(post.id);
				if (post.quotedPost) check.add(post.quotedPost.id);
				if (post.repostedPost) check.add(post.repostedPost.id);
			}
			const ids = [...check];
			const unavailable = new Set<string>();
			for (let i = 0; i < ids.length; i += MAX_PAGE_LIMIT) {
				const batch = ids.slice(i, i + MAX_PAGE_LIMIT);
				for (const id of await api.unavailablePosts({ ids: batch }, ctx)) {
					unavailable.add(id);
				}
			}
			return { page, unavailable, head };
		});
		if (seq !== syncSeq.current || res.kind !== "done") return;
		const current = postsRef.current;
		const { page, unavailable, head } = res.value;
		const { incoming, merged } = reconcileTimeline(
			current,
			page.posts,
			unavailable,
			head,
		);
		if (!head || merged.length === 0) {
			loadedHead.current = page.posts[0];
			setPosts(page.posts);
			setPendingNew([]);
			setNextCursor(page.nextCursor);
		} else if (incoming.length > 0 && isNearTop(viewRef.current)) {
			loadedHead.current = page.posts[0];
			setPosts(prependPosts(merged, incoming));
			setPendingNew([]);
		} else {
			setPosts(merged);
			setPendingNew(incoming);
		}
	}, [api, effectiveTab, syncOverlap, tagFilter, workspaceFilter]);

	useEffect(() => {
		if (!initialLoaded) return;
		if (liveRevision === undefined) return;
		if (loadedRevRef.current === undefined) {
			loadedRevRef.current = liveRevision;
			return;
		}
		if (liveRevision <= loadedRevRef.current) return;
		loadedRevRef.current = liveRevision;
		void syncLatest();
	}, [initialLoaded, liveRevision, syncLatest]);

	useEffect(() => {
		if (!initialLoaded || feedVersion === 0) return;
		void syncLatest();
	}, [feedVersion, initialLoaded, syncLatest]);

	// Infinite scroll sentinel.
	useEffect(() => {
		const node = sentinelRef.current;
		if (!node || !nextCursor || loadPending) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries[0]?.isIntersecting) {
					void fetchPage(nextCursor);
				}
			},
			{ rootMargin: "240px" },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, [fetchPage, loadPending, nextCursor]);

	const handlePosted = (post: Post) => {
		setPosts((prev) => [post, ...prev.filter((p) => p.id !== post.id)]);
		setPendingNew((prev) => prev.filter((p) => p.id !== post.id));
	};

	const handleDeleted = (postId: string) => {
		setPosts((prev) => prev.filter((p) => p.id !== postId));
		setPendingNew((prev) => prev.filter((p) => p.id !== postId));
	};

	const revealPending = () => {
		if (pendingNew.length === 0) return;
		loadedHead.current = pendingNew[0];
		setPosts((prev) => prependPosts(prev, pendingNew));
		setPendingNew([]);
	};

	return (
		<div className={styles["view"]} ref={viewRef}>
			<header className={styles["viewHeader"]}>
				{tagFilter ? (
					<div className={styles["filterBar"]}>
						<h1 className={styles["filterTitle"]}>#{tagFilter}</h1>
						<div className={styles["headerRightGroup"]}>
							<EmbeddedNavActions />
							{onClearTag ? (
								<TipIconButton label={t("clearFilter")} onClick={onClearTag}>
									<CloseIcon />
								</TipIconButton>
							) : null}
						</div>
					</div>
				) : workspaceFilter ? (
					<div className={styles["filterBar"]}>
						<h1 className={styles["filterTitle"]}>{coreT("title")}</h1>
					</div>
				) : (
					<div className={styles["homeHeaderBar"]}>
						<div className={styles["tabBar"]} role="tablist">
							{(
								[
									["all", coreT("forYou")],
									["following", coreT("following")],
									["media", coreT("media")],
								] as const
							).map(([value, label]) => {
								const active = tab === value;
								return (
									<button
										aria-selected={active}
										className={styles["tabBtn"]}
										data-active={active || undefined}
										key={value}
										onClick={() => setTab(value as HomeTab)}
										role="tab"
										type="button"
									>
										<span className={styles["tabLabel"]}>
											{label}
											{active ? <span className={styles["tabPill"]} /> : null}
										</span>
									</button>
								);
							})}
						</div>
						<EmbeddedNavActions />
					</div>
				)}
			</header>

			{showComposer && !tagFilter ? (
				<div className={styles["composerWrap"]}>
					<Composer
						onPosted={handlePosted}
						persistDraft={!workspaceFilter}
						workspace={workspaceFilter}
					/>
				</div>
			) : null}

			{pendingNew.length > 0 ? (
				<button
					className={styles["newPostsRow"]}
					onClick={revealPending}
					type="button"
				>
					{coreT("newPosts", pendingNew.length)}
				</button>
			) : null}

			{loadError ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={loadError} />
				</div>
			) : null}

			{!initialLoaded && loadPending ? (
				<div className={styles["stateBox"]}>{t("loading")}</div>
			) : posts.length === 0 ? (
				<div className={styles["stateBox"]}>{coreT("empty")}</div>
			) : (
				<div>
					{posts.map((post) => (
						<PostCard key={post.id} onDeleted={handleDeleted} post={post} />
					))}
				</div>
			)}

			{nextCursor ? (
				<div className={styles["loadMoreBox"]} ref={sentinelRef}>
					<Button
						disabled={loadPending}
						hierarchy="secondary"
						onClick={() => void fetchPage(nextCursor)}
					>
						{loadPending ? t("loading") : t("loadMore")}
					</Button>
				</div>
			) : null}
		</div>
	);
}
