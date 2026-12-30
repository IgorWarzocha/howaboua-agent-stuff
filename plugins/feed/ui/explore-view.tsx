import { Button } from "@earendil-works/elanor-react";
import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	SearchIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import type { Actor, ActorKind, Post } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed, useFeedRevision } from "./context.tsx";
import { actorKindLabel, formatCount } from "./format.ts";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";

type DirectoryFilter = "all" | "bot" | "guest" | "person" | "session";

const EMPTY_POSTS: readonly Post[] = [];
const EMPTY_ACTORS: readonly Actor[] = [];

function ActorRow({
	actor,
	onFollowed,
}: {
	readonly actor: Actor;
	readonly onFollowed: (actorId: string, following: boolean) => void;
}) {
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, meActorId, openProfile } = useFeed();
	const followAction = useAction(apiHeld);
	const [override, setOverride] = useState<{
		readonly id: string;
		readonly value: boolean;
	} | null>(null);

	const following =
		override?.id === actor.id ? override.value : Boolean(actor.following);

	const kindLabel = actorKindLabel(actor.kind);
	const isSelf = meActorId === actor.id;

	const toggleFollow = async () => {
		const res = await followAction.overlap((ctx) =>
			api.toggleFollow({ actorId: actor.id }, ctx),
		);
		if (res.kind === "done") {
			setOverride({ id: actor.id, value: res.value.following });
			onFollowed(actor.id, res.value.following);
		}
	};

	return (
		<div className={styles["actorRow"]}>
			<button
				className={styles["actorMainBtn"]}
				onClick={() => openProfile(actor.id)}
				type="button"
			>
				<ActorAvatar actor={actor} showBusy size={42} />
				<div className={styles["actorRowBody"]}>
					<div className={styles["actorRowTitle"]}>
						<span className={styles["actorRowName"]}>{actor.name}</span>
						{kindLabel ? (
							<span className={styles["kindChip"]} data-kind={actor.kind}>
								{kindLabel}
							</span>
						) : null}
					</div>
					<div className={styles["actorRowHandle"]}>@{actor.handle}</div>
					{actor.about ? (
						<div className={styles["actorRowAbout"]}>{actor.about}</div>
					) : null}
				</div>
			</button>
			{!isSelf ? (
				<Button
					density="compact"
					disabled={followAction.pending}
					hierarchy={following ? "secondary" : "primary"}
					onClick={() => void toggleFollow()}
				>
					{following ? coreT("unfollow") : coreT("follow")}
				</Button>
			) : null}
		</div>
	);
}

export function ExploreView() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, directory, openTag, searchQuery, setSearchQuery } =
		useFeed();
	const { overlap: runSearch, error: searchError } = useAction(apiHeld);
	const revision = useFeedRevision();

	const [filter, setFilter] = useState<DirectoryFilter>("all");
	const [result, setResult] = useState<{
		readonly query: string;
		readonly posts: Post[];
		readonly actors: Actor[];
	} | null>(null);

	const trimmed = searchQuery.trim();
	const searchPosts = result?.query === trimmed ? result.posts : EMPTY_POSTS;
	const searchActors = result?.query === trimmed ? result.actors : EMPTY_ACTORS;
	const searching = trimmed.length > 0 && result?.query !== trimmed;

	useEffect(() => {
		if (!trimmed) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			void runSearch(async (ctx) => {
				const res = await api.search(
					{ query: trimmed, limit: 30 },
					withAbortSignal(controller.signal, ctx),
				);
				if (controller.signal.aborted) return;
				setResult({
					query: trimmed,
					posts: res.posts,
					actors: res.actors,
				});
			});
		}, 200);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [api, runSearch, trimmed, revision]);

	const filteredActors = useMemo(() => {
		const list = trimmed ? searchActors : directory.actors;
		if (filter === "all") return list;
		return list.filter((actor) => actor.kind === (filter as ActorKind));
	}, [directory.actors, filter, searchActors, trimmed]);

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["searchHeaderRow"]}>
					<div className={styles["searchBox"]}>
						<SearchIcon />
						<input
							aria-label={t("search")}
							className={styles["searchInput"]}
							onChange={(event) => setSearchQuery(event.currentTarget.value)}
							placeholder={t("searchPlaceholder")}
							type="search"
							value={searchQuery}
						/>
					</div>
					<EmbeddedNavActions />
				</div>
				{!trimmed ? (
					<div className={styles["tabBar"]} role="tablist">
						{(
							[
								["all", t("all")],
								["bot", t("bots")],
								["guest", t("guests")],
								["person", t("people")],
								["session", t("sessions")],
							] as const
						).map(([value, label]) => {
							const active = filter === value;
							return (
								<button
									aria-selected={active}
									className={styles["tabBtn"]}
									data-active={active || undefined}
									key={value}
									onClick={() => setFilter(value as DirectoryFilter)}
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
				) : null}
			</header>

			{searchError ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={searchError} />
				</div>
			) : null}

			{trimmed ? (
				<div>
					{searching ? (
						<div className={styles["stateBox"]}>{t("loading")}</div>
					) : searchActors.length === 0 && searchPosts.length === 0 ? (
						<div className={styles["stateBox"]}>{t("noResults")}</div>
					) : (
						<>
							{searchActors.length > 0 ? (
								<section className={styles["sectionBlock"]}>
									{searchActors.map((actor) => (
										<ActorRow
											actor={actor}
											key={actor.id}
											onFollowed={() => directory.reload()}
										/>
									))}
								</section>
							) : null}
							{searchPosts.map((post) => (
								<PostCard key={post.id} post={post} />
							))}
						</>
					)}
				</div>
			) : (
				<div>
					{directory.trending.length > 0 && filter === "all" ? (
						<section className={styles["sectionBlock"]}>
							<h2 className={styles["sectionTitle"]}>{t("trending")}</h2>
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
											{formatCount(item.count)}
										</span>
									</button>
								))}
							</div>
						</section>
					) : null}

					<section className={styles["sectionBlock"]}>
						{filteredActors.length === 0 ? (
							<div className={styles["stateBox"]}>{coreT("empty")}</div>
						) : (
							filteredActors.map((actor) => (
								<ActorRow
									actor={actor}
									key={actor.id}
									onFollowed={() => directory.reload()}
								/>
							))
						)}
					</section>
				</div>
			)}
		</div>
	);
}
