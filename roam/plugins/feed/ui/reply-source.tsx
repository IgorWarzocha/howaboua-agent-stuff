import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Post, PostSummary } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { formatFullTime, formatRelativeTime } from "./format.ts";
import { webMessages } from "./messages.ts";
import styles from "./reply-source.module.css";

function Summary({ post }: { readonly post: PostSummary }) {
	const { t } = useMessages(webMessages);
	if (post.deleted) return <span>{t("deletedPost")}</span>;
	const excerpt =
		post.text ||
		post.poll?.question ||
		post.poll?.options.map((option) => option.label).join(" · ") ||
		post.card?.title ||
		post.media[0]?.alt ||
		post.links[0]?.label ||
		(post.media.length ? t("media") : post.card ? t("cardLabel") : "");
	return (
		<>
			<div className={styles["byline"]}>
				<strong>{post.author.name}</strong>
				<span>@{post.author.handle}</span>
				<time
					dateTime={new Date(post.createdAt).toISOString()}
					title={formatFullTime(post.createdAt)}
				>
					{formatRelativeTime(post.createdAt)}
				</time>
			</div>
			{excerpt ? (
				<div className={styles["excerpt"]} dir="auto">
					{excerpt}
				</div>
			) : null}
		</>
	);
}

export function ReplySource({ post }: { readonly post: Post }) {
	const { t } = useMessages(webMessages);
	return (
		<div className={styles["source"]}>
			<div className={styles["rail"]} aria-hidden="true">
				<ActorAvatar actor={post.author} />
			</div>
			<div>
				<Summary post={post} />
				{post.quotedPost ? (
					<blockquote className={styles["quote"]}>
						<Summary post={post.quotedPost} />
					</blockquote>
				) : null}
				<div className={styles["recipient"]}>
					{t("replyingTo", post.author.handle)}
				</div>
			</div>
		</div>
	);
}
