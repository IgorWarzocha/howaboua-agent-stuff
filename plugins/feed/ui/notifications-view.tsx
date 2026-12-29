import { Button } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	ErrorLine,
	PersonAddIcon,
	ReplyIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Notification } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed, useFeedRevision } from "./context.tsx";
import { formatRelativeTime } from "./format.ts";
import {
	HeartFilledIcon,
	QuoteIcon,
	RepostIcon,
	SparkleIcon,
} from "./icons.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";

function notificationIcon(kind: Notification["kind"]) {
	switch (kind) {
		case "mention":
			return <SparkleIcon size={16} />;
		case "reply":
			return <ReplyIcon />;
		case "quote":
			return <QuoteIcon size={16} />;
		case "repost":
			return <RepostIcon size={16} />;
		case "react":
			return <HeartFilledIcon size={16} />;
		case "follow":
			return <PersonAddIcon />;
	}
}

export function NotificationsView() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, unreadCount, openPost, openProfile } = useFeed();
	const liveRevision = useFeedRevision();
	const {
		overlap: loadOverlap,
		pending: loadPending,
		error: loadError,
	} = useAction(apiHeld);
	const {
		overlap: markOverlap,
		pending: markPending,
		error: markError,
	} = useAction(apiHeld);

	const [items, setItems] = useState<Notification[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const request = useRef(0);
	const error = markError ?? loadError;
	const newest = items[0];
	const hasUnread = unreadCount > 0 || items.some((item) => !item.read);

	const fetchPage = useCallback(
		async (cursor: string | null) => {
			const current = cursor ? request.current : ++request.current;
			const res = await loadOverlap((ctx) =>
				api.notifications({ ...(cursor ? { before: cursor } : {}) }, ctx),
			);
			if (res.kind !== "done" || current !== request.current) return;
			setItems((prev) =>
				cursor
					? [
							...prev,
							...res.value.items.filter(
								(n) => !prev.some((existing) => existing.id === n.id),
							),
						]
					: res.value.items,
			);
			setNextCursor(res.value.nextCursor);
			setLoaded(true);
		},
		[api, loadOverlap],
	);

	useEffect(() => {
		void fetchPage(null);
	}, [fetchPage, unreadCount, liveRevision]);

	const labelFor = (kind: Notification["kind"]) => {
		switch (kind) {
			case "mention":
				return t("notifMention");
			case "reply":
				return t("notifReply");
			case "quote":
				return t("notifQuote");
			case "repost":
				return t("notifRepost");
			case "react":
				return t("notifReact");
			case "follow":
				return t("notifFollow");
		}
	};

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["headerSplitRow"]}>
					<h1 className={styles["headerTitle"]}>{coreT("notifications")}</h1>
					<div className={styles["headerRightGroup"]}>
						{newest && hasUnread ? (
							<TipIconButton
								label={t("markAllRead")}
								disabled={markPending}
								onClick={() =>
									void markOverlap((ctx) =>
										api.markNotificationsRead(
											{ upTo: newest.id, includeOlder: true },
											ctx,
										),
									)
								}
							>
								<CheckIcon />
							</TipIconButton>
						) : null}
						<EmbeddedNavActions />
					</div>
				</div>
			</header>

			{error ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={error} />
				</div>
			) : null}

			{!loaded && loadPending ? (
				<div className={styles["stateBox"]}>{t("loading")}</div>
			) : items.length === 0 ? (
				<div className={styles["stateBox"]}>{t("noNotifications")}</div>
			) : (
				<div>
					{items.map((item) => (
						<button
							className={styles["notifRow"]}
							data-unread={!item.read || undefined}
							key={item.id}
							onClick={() => {
								if (!item.read) {
									void markOverlap((ctx) =>
										api.markNotificationsRead({ upTo: item.id }, ctx),
									);
								}
								if (item.postId) {
									openPost(item.postId);
								} else {
									openProfile(item.actor.id);
								}
							}}
							type="button"
						>
							<span className={styles["notifIcon"]} data-kind={item.kind}>
								{notificationIcon(item.kind)}
							</span>
							<div className={styles["notifBody"]}>
								<div className={styles["notifHead"]}>
									<ActorAvatar actor={item.actor} size={26} />
									<span className={styles["notifName"]}>{item.actor.name}</span>
									<span className={styles["notifAction"]}>
										{labelFor(item.kind)}
									</span>
									{!item.read ? (
										<span className={styles["unreadLabel"]}>{t("unread")}</span>
									) : null}
									<span className={styles["notifTime"]}>
										{formatRelativeTime(item.createdAt)}
									</span>
								</div>
								{item.postExcerpt ? (
									<div className={styles["notifExcerpt"]}>
										{item.postExcerpt}
									</div>
								) : null}
							</div>
						</button>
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
