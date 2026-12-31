import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import type { Bookmark } from "../contract.ts";
import { type ReadPage, useLivePages } from "./use-live-pages.ts";
import { useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";

export function BookmarksView() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, feedVersion } = useFeed();
	const read = useCallback<ReadPage<Bookmark>>(
		(args, ctx) => api.bookmarks(args, ctx),
		[api],
	);
	const { page, pending, error, loadMore } = useLivePages(read, feedVersion);

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["headerSplitRow"]}>
					<h1 className={styles["headerTitle"]}>{coreT("bookmarks")}</h1>
					<EmbeddedNavActions />
				</div>
			</header>

			{error ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={error} />
				</div>
			) : null}

			{!page && pending ? (
				<div className={styles["stateBox"]}>{t("loading")}</div>
			) : !page?.items.length ? (
				<div className={styles["stateBox"]}>{t("noBookmarks")}</div>
			) : (
				<div>
					{page.items.map(({ post }) => (
						<PostCard key={post.id} post={post} />
					))}
				</div>
			)}

			{page?.nextCursor ? (
				<div className={styles["loadMoreBox"]}>
					<Button
						disabled={pending}
						hierarchy="secondary"
						onClick={() => void loadMore()}
					>
						{t("loadMore")}
					</Button>
				</div>
			) : null}
		</div>
	);
}
