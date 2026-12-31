import { Button } from "@earendil-works/elanor-react";
import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	SearchIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Actor, ActorKind, Post } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed } from "./context.tsx";
import { type ReadPage, useLivePages } from "./use-live-pages.ts";
import { actorKindLabel, formatCount } from "./format.ts";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";

type DirectoryFilter = "all" | "bot" | "guest" | "person" | "session";

const EMPTY_ACTORS: readonly Actor[] = [];

function ActorRow({ actor }: { readonly actor: Actor }) {
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, canParticipate, directory, meActorId, openProfile } =
		useFeed();
	const followAction = useAction(apiHeld);
	const [override, setOverride] = useState<{
		readonly base: Actor;
		readonly value: boolean;
	} | null>(null);

	const following =
		override?.base === actor ? override.value : Boolean(actor.following);

	const kindLabel = actorKindLabel(actor.kind);
	const isSelf = meActorId === actor.id;

	const toggleFollow = async () => {
		const res = await followAction.overlap((ctx) =>
			api.toggleFollow({ actorId: actor.id }, ctx),
		);
		if (res.kind === "done") {
			setOverride({ base: actor, value: res.value.following });
			directory.reload();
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
			{canParticipate(null) && !isSelf ? (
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

function SearchResults({
	query,
	signal,
}: {
	query: string;
	signal: AbortSignal;
}) {
	const { t } = useMessages(webMessages);
	const { api } = useFeed();
	const read = useCallback<ReadPage<Post, readonly Actor[]>>(
		async (args, ctx) => {
			const { posts, actors, nextCursor } = await api.search(
				{ query, ...args },
				withAbortSignal(signal, ctx),
			);
			return { items: posts, meta: actors, nextCursor };
		},
		[api, query, signal],
	);
	const { page, pending, error, loadMore } = useLivePages(read);
	const actors = page?.meta ?? EMPTY_ACTORS;
	return (
		<div>
			{error ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={error} />
				</div>
			) : null}
			{!error && !actors.length && !page?.items.length ? (
				<div className={styles["stateBox"]}>
					{page ? t("noResults") : t("loading")}
				</div>
			) : null}
			{actors.length ? (
				<section className={styles["sectionBlock"]}>
					{actors.map((actor) => (
						<ActorRow actor={actor} key={actor.id} />
					))}
				</section>
			) : null}
			{page?.items.map((post) => (
				<PostCard key={post.id} post={post} />
			))}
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

export function ExploreView() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { directory, openTag, searchQuery, setSearchQuery } = useFeed();
	const [filter, setFilter] = useState<DirectoryFilter>("all");
	const [search, setSearch] = useState<{
		query: string;
		signal: AbortSignal;
	}>();
	const trimmed = searchQuery.trim();
	useEffect(() => {
		if (!trimmed) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			setSearch({ query: trimmed, signal: controller.signal });
		}, 200);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [trimmed]);

	const filteredActors = useMemo(() => {
		const list = directory.actors;
		if (filter === "all") return list;
		return list.filter((actor) => actor.kind === (filter as ActorKind));
	}, [directory.actors, filter]);

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["searchHeaderRow"]}>
					<label className={styles["searchBox"]}>
						<SearchIcon />
						<input
							aria-label={t("search")}
							className={styles["searchInput"]}
							onChange={(event) => setSearchQuery(event.currentTarget.value)}
							placeholder={t("searchPlaceholder")}
							type="search"
							value={searchQuery}
						/>
					</label>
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

			{trimmed ? (
				search?.query === trimmed && !search.signal.aborted ? (
					<SearchResults key={trimmed} query={trimmed} signal={search.signal} />
				) : (
					<div className={styles["stateBox"]}>{t("loading")}</div>
				)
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
								<ActorRow actor={actor} key={actor.id} />
							))
						)}
					</section>
				</div>
			)}
		</div>
	);
}
