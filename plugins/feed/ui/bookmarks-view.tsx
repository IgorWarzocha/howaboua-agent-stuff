import { Button } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import type { Post } from "../contract.ts";
import { useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";

export function BookmarksView() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, feedVersion } = useFeed();
	const {
		overlap: loadOverlap,
		pending: loadPending,
		error: loadError,
	} = useAction(apiHeld);

	const [posts, setPosts] = useState<Post[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);

	const fetchPage = useCallback(
		async (cursor: string | null) => {
			const res = await loadOverlap((ctx) =>
				api.bookmarks({ ...(cursor ? { before: cursor } : {}) }, ctx),
			);
			if (res.kind !== "done") return;
			setPosts((prev) =>
				cursor
					? [
							...prev,
							...res.value.posts.filter(
								(p) => !prev.some((existing) => existing.id === p.id),
							),
						]
					: res.value.posts,
			);
			setNextCursor(res.value.nextCursor);
			setLoaded(true);
		},
		[api, loadOverlap],
	);

	useEffect(() => {
		void fetchPage(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [feedVersion]);

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["headerSplitRow"]}>
					<h1 className={styles["headerTitle"]}>{coreT("bookmarks")}</h1>
					<EmbeddedNavActions />
				</div>
			</header>

			{loadError ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={loadError} />
				</div>
			) : null}

			{!loaded && loadPending ? (
				<div className={styles["stateBox"]}>{t("loading")}</div>
			) : posts.length === 0 ? (
				<div className={styles["stateBox"]}>{t("noBookmarks")}</div>
			) : (
				<div>
					{posts.map((post) => (
						<PostCard
							key={post.id}
							onDeleted={(id) =>
								setPosts((prev) => prev.filter((item) => item.id !== id))
							}
							post={post}
						/>
					))}
				</div>
			)}

			{nextCursor ? (
				<div className={styles["loadMoreBox"]}>
					<Button
						disabled={loadPending}
						hierarchy="secondary"
						onClick={() => void fetchPage(nextCursor)}
					>
						{t("loadMore")}
					</Button>
				</div>
			) : null}
		</div>
	);
}
