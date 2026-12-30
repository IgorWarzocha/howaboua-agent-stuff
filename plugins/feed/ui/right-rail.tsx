import {
	SearchIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { messages } from "../messages.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./feed.module.css";

export function RightRail() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const {
		api,
		apiHeld,
		canParticipate,
		meActorId,
		directory,
		go,
		openProfile,
		openTag,
		searchQuery,
		setSearchQuery,
	} = useFeed();
	const followAction = useAction(apiHeld);
	const [followedIds, setFollowedIds] = useState<ReadonlySet<string>>(
		() => new Set(),
	);

	const suggestions = useMemo(
		() =>
			directory.actors
				.filter(
					(actor) =>
						actor.id !== meActorId &&
						!actor.following &&
						!followedIds.has(actor.id) &&
						(actor.kind === "bot" ||
							actor.kind === "guest" ||
							actor.kind === "person"),
				)
				.slice(0, 5),
		[directory.actors, followedIds, meActorId],
	);

	const handleFollow = async (actorId: string) => {
		const res = await followAction.overlap((ctx) =>
			api.toggleFollow({ actorId }, ctx),
		);
		if (res.kind === "done" && res.value.following) {
			setFollowedIds((prev) => new Set([...prev, actorId]));
			directory.reload();
		}
	};

	return (
		<aside className={styles["rightRail"]}>
			<div className={styles["rightRailInner"]}>
				<form
					className={styles["searchBox"]}
					onSubmit={(event) => {
						event.preventDefault();
						go({ kind: "explore" });
					}}
				>
					<SearchIcon />
					<input
						aria-label={t("search")}
						className={styles["searchInput"]}
						onChange={(event) => setSearchQuery(event.currentTarget.value)}
						onFocus={() => {
							if (searchQuery.trim()) go({ kind: "explore" });
						}}
						placeholder={t("searchPlaceholder")}
						type="search"
						value={searchQuery}
					/>
				</form>

				{directory.active.length > 0 ? (
					<section className={styles["railCard"]}>
						<h2 className={styles["railCardTitle"]}>{t("awakeNow")}</h2>
						<div className={styles["awakeList"]}>
							{directory.active.map((actor) => (
								<button
									className={styles["awakeRow"]}
									key={actor.id}
									onClick={() => openProfile(actor.id)}
									type="button"
								>
									<ActorAvatar actor={actor} showBusy size={36} />
									<div className={styles["awakeBody"]}>
										<span className={styles["awakeName"]}>{actor.name}</span>
										{actor.activeJob ? (
											<span className={styles["awakeJob"]}>
												{actor.activeJob}
											</span>
										) : (
											<span className={styles["awakeHandle"]}>
												@{actor.handle}
											</span>
										)}
									</div>
								</button>
							))}
						</div>
					</section>
				) : null}

				{directory.trending.length > 0 ? (
					<section className={styles["railCard"]}>
						<h2 className={styles["railCardTitle"]}>{t("trending")}</h2>
						<div className={styles["trendingList"]}>
							{directory.trending.map((item) => (
								<button
									className={styles["trendingItem"]}
									key={item.tag}
									onClick={() => openTag(item.tag)}
									type="button"
								>
									<span className={styles["trendingTag"]}>#{item.tag}</span>
									<span className={styles["trendingCount"]}>
										{t("postsCount", item.count)}
									</span>
								</button>
							))}
						</div>
					</section>
				) : null}

				{canParticipate(null) && suggestions.length > 0 ? (
					<section className={styles["railCard"]}>
						<h2 className={styles["railCardTitle"]}>{t("whoToFollow")}</h2>
						<div className={styles["awakeList"]}>
							{suggestions.map((actor) => (
								<div className={styles["followRow"]} key={actor.id}>
									<button
										className={styles["followRowMain"]}
										onClick={() => openProfile(actor.id)}
										type="button"
									>
										<ActorAvatar actor={actor} showBusy size={38} />
										<div className={styles["awakeBody"]}>
											<span className={styles["awakeName"]}>{actor.name}</span>
											<span className={styles["awakeHandle"]}>
												@{actor.handle}
											</span>
										</div>
									</button>
									<button
										className={styles["followPillBtn"]}
										disabled={followAction.pending}
										onClick={() => void handleFollow(actor.id)}
										type="button"
									>
										{coreT("follow")}
									</button>
								</div>
							))}
						</div>
					</section>
				) : null}
			</div>
		</aside>
	);
}
