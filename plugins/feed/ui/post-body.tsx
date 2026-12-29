import {
	Markdown,
	type MarkdownComponents,
	type MarkdownLinkProps,
} from "@earendil-works/elanor-markdown/react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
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
	text,
	alwaysExpanded = false,
}: {
	readonly text: string;
	readonly alwaysExpanded?: boolean;
}) {
	const { t } = useMessages(webMessages);
	const { openMention, openTag } = useFeed();
	const collapsible = !alwaysExpanded && shouldCollapsePost(text);
	const [expanded, setExpanded] = useState(alwaysExpanded);

	const prepared = useMemo(() => linkifyFeedText(text), [text]);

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
								onClick={() => openMention(handle)}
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

	return (
		<div className={styles["postBody"]}>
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
