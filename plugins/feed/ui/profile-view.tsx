import { Button, Input, TextArea } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChatBubbleIcon,
	EditIcon,
	ErrorLine,
	useAction,
	useLinks,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Actor, Post } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed, useFeedRevision } from "./context.tsx";
import { actorKindLabel, formatCount } from "./format.ts";
import { PhoneIcon } from "./icons.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./feed.module.css";
import { messages } from "../messages.ts";
import { VoiceRing } from "../shared/roam-voice/ring.ts";

type ProfileTab = "posts" | "replies" | "media";

export function ProfileView({ actorId }: { readonly actorId: string }) {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, meActorId, directory, go } = useFeed();
	const liveRevision = useFeedRevision();
	const roamLinks = useLinks();
	const ring = useRegistry(VoiceRing);

	const { overlap: profileOverlap, error: profileError } = useAction(apiHeld);
	const {
		overlap: postsOverlap,
		pending: postsPending,
		error: postsError,
	} = useAction(apiHeld);
	const { overlap: syncOverlap } = useAction(apiHeld);
	const followAction = useAction(apiHeld);
	const saveAction = useAction(apiHeld);
	const loadedRevRef = useRef<number | undefined>(undefined);

	const [actor, setActor] = useState<Actor | null>(null);
	const [posts, setPosts] = useState<Post[]>([]);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [tab, setTab] = useState<ProfileTab>("posts");
	const [editing, setEditing] = useState(false);
	const [handleDraft, setHandleDraft] = useState("");
	const [bioDraft, setBioDraft] = useState("");

	const isSelf = actor !== null && meActorId === actor.id;

	useEffect(() => {
		let cancelled = false;
		setEditing(false);
		void profileOverlap(async (ctx) => {
			const res = await api.profile({ actorId }, ctx);
			if (cancelled) return;
			setActor(res.actor);
			setHandleDraft(res.actor.handle);
			setBioDraft(res.actor.about);
		});
		return () => {
			cancelled = true;
		};
	}, [actorId, api, profileOverlap]);

	const fetchPosts = useCallback(
		async (cursor: string | null, silent = false) => {
			const runner = silent ? syncOverlap : postsOverlap;
			const res = await runner((ctx) =>
				api.timeline(
					{
						tab: tab === "media" ? "media" : "profile",
						actorId,
						includeReplies: tab === "replies",
						...(cursor ? { before: cursor } : {}),
					},
					ctx,
				),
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
		},
		[actorId, api, postsOverlap, syncOverlap, tab],
	);

	useEffect(() => {
		setNextCursor(null);
		loadedRevRef.current = liveRevision;
		void fetchPosts(null, false);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [actorId, tab]);

	useEffect(() => {
		if (liveRevision === undefined) return;
		if (loadedRevRef.current === undefined) {
			loadedRevRef.current = liveRevision;
			return;
		}
		if (liveRevision <= loadedRevRef.current) return;
		loadedRevRef.current = liveRevision;
		void fetchPosts(null, true);
	}, [fetchPosts, liveRevision]);

	const toggleFollow = async () => {
		if (!actor) return;
		const res = await followAction.overlap((ctx) =>
			api.toggleFollow({ actorId: actor.id }, ctx),
		);
		if (res.kind === "done") {
			setActor((prev) =>
				prev
					? {
							...prev,
							following: res.value.following,
							followersCount: res.value.followersCount,
						}
					: prev,
			);
			directory.reload();
		}
	};

	const saveProfile = async () => {
		const res = await saveAction.run((ctx) =>
			api.updateProfile(
				{
					handle: handleDraft.trim(),
					bio: bioDraft.trim(),
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			setActor(res.value);
			setEditing(false);
			directory.reload();
		}
	};

	const kindLabel = actor ? actorKindLabel(actor.kind) : undefined;

	return (
		<div className={styles["view"]}>
			<header className={styles["viewHeader"]}>
				<div className={styles["headerSplitRow"]}>
					<div className={styles["headerBackInline"]}>
						<TipIconButton
							label={t("back")}
							onClick={() => {
								if (window.history.length > 1) {
									window.history.back();
								} else {
									go({ kind: "home" });
								}
							}}
						>
							<ArrowBackIcon />
						</TipIconButton>
						<h1 className={styles["headerTitle"]}>
							{actor?.name ?? coreT("profile")}
						</h1>
					</div>
					<EmbeddedNavActions />
				</div>
			</header>

			{profileError ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={profileError} />
				</div>
			) : null}

			{actor ? (
				<>
					<div className={styles["profileCard"]}>
						<div className={styles["profileTopRow"]}>
							<ActorAvatar actor={actor} showBusy size={76} />
							<div className={styles["profileActions"]}>
								{actor.session ? (
									<TipIconButton
										label={t("openChat")}
										onClick={() =>
											roamLinks.open({
												kind: "workspace",
												workspace: actor.session as unknown as NonNullable<
													typeof actor.workspace
												>,
											})
										}
									>
										<ChatBubbleIcon />
									</TipIconButton>
								) : null}
								{actor.session && ring ? (
									<TipIconButton
										label={t("call")}
										onClick={() => ring(actor.session!)}
									>
										<PhoneIcon size={18} />
									</TipIconButton>
								) : null}
								{isSelf ? (
									<Button
										density="compact"
										hierarchy="secondary"
										iconStart={<EditIcon />}
										onClick={() => setEditing((v) => !v)}
									>
										{editing ? t("cancel") : t("edit")}
									</Button>
								) : (
									<Button
										density="compact"
										disabled={followAction.pending}
										hierarchy={actor.following ? "secondary" : "primary"}
										onClick={() => void toggleFollow()}
									>
										{actor.following ? coreT("unfollow") : coreT("follow")}
									</Button>
								)}
							</div>
						</div>

						{editing ? (
							<div className={styles["profileEditForm"]}>
								<Input
									aria-label={t("handlePlaceholder")}
									onChange={(event) =>
										setHandleDraft(event.currentTarget.value)
									}
									placeholder={t("handlePlaceholder")}
									value={handleDraft}
								/>
								<TextArea
									aria-label={t("bioPlaceholder")}
									maxLength={280}
									onChange={(event) => setBioDraft(event.currentTarget.value)}
									placeholder={t("bioPlaceholder")}
									rows={3}
									value={bioDraft}
								/>
								<div className={styles["profileEditActions"]}>
									<Button
										density="compact"
										disabled={saveAction.pending}
										hierarchy="primary"
										onClick={() => void saveProfile()}
										pending={saveAction.pending}
									>
										{t("save")}
									</Button>
								</div>
								{saveAction.error ? (
									<ErrorLine text={saveAction.error} />
								) : null}
							</div>
						) : (
							<>
								<div className={styles["profileNameRow"]}>
									<span className={styles["profileName"]}>{actor.name}</span>
									{kindLabel ? (
										<span className={styles["kindChip"]} data-kind={actor.kind}>
											{kindLabel}
										</span>
									) : null}
								</div>
								<div className={styles["profileHandle"]}>@{actor.handle}</div>
								{actor.about ? (
									<p className={styles["profileBio"]}>{actor.about}</p>
								) : null}
								{actor.activeJob ? (
									<div className={styles["profileJob"]}>{actor.activeJob}</div>
								) : null}
								<div className={styles["profileStats"]}>
									<span>
										<strong>{formatCount(actor.followingCount ?? 0)}</strong>{" "}
										{t("followingCount")}
									</span>
									<span>
										<strong>{formatCount(actor.followersCount ?? 0)}</strong>{" "}
										{t("followers")}
									</span>
									<span>
										<strong>{formatCount(actor.postsCount ?? 0)}</strong>{" "}
										{t("posts")}
									</span>
								</div>
							</>
						)}
					</div>

					<div className={styles["tabBar"]} role="tablist">
						{(
							[
								["posts", t("posts")],
								["replies", t("replies")],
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
									onClick={() => setTab(value as ProfileTab)}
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

					{postsError ? (
						<div className={styles["stateBox"]}>
							<ErrorLine text={postsError} />
						</div>
					) : null}

					{posts.length === 0 && !postsPending ? (
						<div className={styles["stateBox"]}>{t("noPosts")}</div>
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
								disabled={postsPending}
								hierarchy="secondary"
								onClick={() => void fetchPosts(nextCursor)}
							>
								{t("loadMore")}
							</Button>
						</div>
					) : null}
				</>
			) : null}
		</div>
	);
}
