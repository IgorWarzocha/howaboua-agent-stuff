import {
	Markdown,
	type MarkdownComponents,
	type MarkdownLinkProps,
} from "@earendil-works/elanor-markdown/react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useMemo, useState } from "react";
import type { PostSummary } from "../contract.ts";
import { isReservedMentionGroupHandle } from "../mention-groups.ts";
import { useFeed } from "./context.tsx";
import {
	linkifyFeedText,
	MENTION_SCHEME,
	shouldCollapsePost,
	TAG_SCHEME,
} from "./format.ts";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

export function PostBody({
	post,
	alwaysExpanded = false,
}: {
	readonly post: Pick<PostSummary, "text" | "id" | "editedAt">;
	readonly alwaysExpanded?: boolean;
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld, openProfile, openTag, openPost } = useFeed();
	const { run } = useAction(apiHeld);
	const { text, id: postId, editedAt } = post;
	const collapsible = !alwaysExpanded && shouldCollapsePost(text);
	const [expanded, setExpanded] = useState(alwaysExpanded);

	const prepared = useMemo(() => linkifyFeedText(text), [text]);

	const openMention = useCallback(
		async (handle: string) => {
			const result = await run((ctx) =>
				api.mentionTarget(
					{ postId, handle, ...(editedAt !== undefined ? { editedAt } : {}) },
					ctx,
				),
			);
			if (result.kind === "done" && result.value) openProfile(result.value);
		},
		[api, run, postId, editedAt, openProfile],
	);

	const components = useMemo<Partial<MarkdownComponents>>(
		() => ({
			link: ({ target, children }: MarkdownLinkProps) => {
				if (target.kind === "local") {
					if (target.raw.startsWith(MENTION_SCHEME)) {
						const handle = decodeURIComponent(
							target.raw.slice(MENTION_SCHEME.length),
						);
						if (isReservedMentionGroupHandle(handle)) {
							return <span className={styles["inlineToken"]}>{children}</span>;
						}
						return (
							<button
								className={styles["inlineToken"]}
								onClick={() => void openMention(handle)}
								type="button"
							>
								{children}
							</button>
						);
					}
					if (target.raw.startsWith(TAG_SCHEME)) {
						const tag = decodeURIComponent(target.raw.slice(TAG_SCHEME.length));
						return (
							<button
								className={styles["inlineToken"]}
								onClick={() => openTag(tag)}
								type="button"
							>
								{children}
							</button>
						);
					}
					return <span>{children}</span>;
				}
				return (
					<a
						className={styles["bodyLink"]}
						href={target.href}
						rel="noreferrer"
						target="_blank"
					>
						{children}
					</a>
				);
			},
		}),
		[openMention, openTag],
	);

	if (!text.trim()) return null;

	// The sibling thread button owns keyboard activation. Keep selectable Markdown
	// and its links outside that button, forwarding only unselected text clicks.
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
		<div
			className={styles["postBody"]}
			onClick={(event) => {
				if (
					alwaysExpanded ||
					!window.getSelection()?.isCollapsed ||
					!(event.target instanceof Element) ||
					event.target.closest("a,button")
				)
					return;
				openPost(postId);
			}}
		>
			<div
				className={
					collapsible && !expanded
						? styles["bodyCollapsed"]
						: styles["bodyExpanded"]
				}
			>
				<Markdown breaks components={components} text={prepared} />
			</div>
			{collapsible ? (
				<button
					className={styles["showMoreBtn"]}
					onClick={() => setExpanded((v) => !v)}
					type="button"
				>
					{expanded ? t("showLess") : t("showMore")}
				</button>
			) : null}
		</div>
	);
}
