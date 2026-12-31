import {
	ArrowBackIcon,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Post } from "../contract.ts";
import { messages } from "../messages.ts";
import { Composer } from "./composer.tsx";
import { useFeed, useFeedRevision } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { EmbeddedNavActions } from "./nav.tsx";
import { PostCard } from "./post-card.tsx";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./feed.module.css";

export function ThreadView({ postId }: { readonly postId: string }) {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { api, apiHeld, canParticipate, go } = useFeed();
	const liveRevision = useFeedRevision();
	const {
		overlap: loadOverlap,
		pending: loadPending,
		error: loadError,
	} = useAction(apiHeld);
	const { overlap: syncOverlap } = useAction(apiHeld);

	const [parents, setParents] = useState<Post[]>([]);
	const [post, setPost] = useState<Post | null>(null);
	const [replies, setReplies] = useState<Post[]>([]);

	const reqSeq = useRef(0);
	const loadedRevRef = useRef<number | undefined>(undefined);

	const loadThread = useCallback(
		async (silent: boolean) => {
			const seq = ++reqSeq.current;
			const runner = silent ? syncOverlap : loadOverlap;
			const res = await runner((ctx) => api.thread({ postId }, ctx));
			if (seq !== reqSeq.current || res.kind !== "done") return;
			setParents(res.value.parents);
			setPost(res.value.post);
			setReplies(res.value.replies);
		},
		[api, loadOverlap, postId, syncOverlap],
	);

	useEffect(() => {
		setParents([]);
		setPost(null);
		setReplies([]);
		loadedRevRef.current = liveRevision;
		void loadThread(false);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [postId]);

	// Keep the open thread live as replies, reactions, and poll votes arrive.
	useEffect(() => {
		if (liveRevision === undefined) return;
		if (loadedRevRef.current === undefined) {
			loadedRevRef.current = liveRevision;
			return;
		}
		if (liveRevision === loadedRevRef.current) return;
		loadedRevRef.current = liveRevision;
		void loadThread(true);
	}, [liveRevision, loadThread]);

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
						<h1 className={styles["headerTitle"]}>{coreT("post")}</h1>
					</div>
					<EmbeddedNavActions />
				</div>
			</header>

			{loadError ? (
				<div className={styles["stateBox"]}>
					<ErrorLine text={loadError} />
				</div>
			) : null}

			{!post && loadPending ? (
				<div className={styles["stateBox"]}>{t("loading")}</div>
			) : post ? (
				<>
					{parents.map((parent, idx) => (
						<PostCard
							connectAbove={idx > 0}
							connectBelow
							key={parent.id}
							post={parent}
							variant="parent"
						/>
					))}

					<PostCard
						connectAbove={parents.length > 0}
						post={post}
						variant="hero"
					/>

					{canParticipate(post.workspace) ? (
						<div className={styles["composerWrap"]}>
							<Composer
								compact
								onPosted={(reply) => {
									setReplies((prev) =>
										prev.some((r) => r.id === reply.id)
											? prev
											: [...prev, reply],
									);
									setPost((prev) =>
										prev ? { ...prev, replyCount: prev.replyCount + 1 } : prev,
									);
								}}
								replyTo={post}
								workspace={post.workspace}
							/>
						</div>
					) : null}

					<div>
						{replies.map((reply, idx) => {
							const prev = idx > 0 ? replies[idx - 1] : undefined;
							const next =
								idx + 1 < replies.length ? replies[idx + 1] : undefined;
							const connectAbove =
								prev !== undefined && reply.replyTo === prev.id;
							const connectBelow =
								next !== undefined && next.replyTo === reply.id;
							return (
								<PostCard
									connectAbove={connectAbove}
									connectBelow={connectBelow}
									key={reply.id}
									onDeleted={(id) => {
										setReplies((items) =>
											items.filter((item) => item.id !== id),
										);
										setPost((cur) =>
											cur
												? {
														...cur,
														replyCount: Math.max(0, cur.replyCount - 1),
													}
												: cur,
										);
									}}
									post={reply}
								/>
							);
						})}
					</div>
				</>
			) : null}
		</div>
	);
}
