import { Mention } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	ForumIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ChipProps,
	type MentionTypePage,
	mentionType,
	type SourceProps,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect } from "react";
import { FeedApi, FeedPostMention, type Post } from "../contract.ts";
import { messages } from "../messages.ts";
import { FeedApp } from "../plugin.ts";
import { NO_READ } from "./context.tsx";
import { feedRoute } from "./route.ts";

type Subject = { postId: string };

const MAX_SNIPPET = 48;
const DEBOUNCE_MS = 150;

function labelFor(post: Post): string {
	const clean = post.text.replaceAll(/\s+/gu, " ").trim();
	const snippet =
		clean.length > MAX_SNIPPET ? `${clean.slice(0, MAX_SNIPPET)}…` : clean;
	return snippet
		? `@${post.author.handle}: ${snippet}`
		: `@${post.author.handle} (${post.id.slice(-6)})`;
}

function FeedPostSource({ query, base, report }: SourceProps<Subject>) {
	const { t } = useMessages(messages);
	const hold = useHeld(FeedApi, {}, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);

	useEffect(() => {
		if (!base) {
			report({ query, done: true, items: [] });
			return;
		}
		if (hold.kind === "loading") {
			report({ query, done: false, items: [] });
			return;
		}
		if (!held) {
			report({ query, done: true, items: [] });
			return;
		}
		let cancelled = false;
		const trimmed = query.trim();
		const timer = setTimeout(
			() => {
				void overlap(async (ctx) => {
					try {
						const posts = trimmed
							? (await held.plain.search({ query: trimmed, limit: 10 }, ctx))
									.posts
							: (await held.plain.timeline({ tab: "all", limit: 8 }, ctx))
									.posts;
						if (cancelled) return;
						report({
							query,
							done: true,
							items: posts.map((post, index) => ({
								key: post.id,
								subject: { postId: post.id },
								label: labelFor(post),
								hint: post.workspaceName || t("scopeGlobal"),
								score: trimmed
									? Math.max(
											1,
											rankLabel(
												trimmed,
												`${post.author.handle} ${post.author.name} ${post.text}`,
											),
										)
									: Math.max(0.1, 1 - index * 0.05),
							})),
						});
					} catch {
						if (!cancelled) report({ query, done: true, items: [] });
					}
				});
			},
			trimmed ? DEBOUNCE_MS : 0,
		);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [base, held, hold.kind, overlap, query, report, t]);

	return null;
}

const FeedPostChip = ({ label, WithTooltip }: ChipProps<Subject>) => (
	<WithTooltip
		render={
			<Mention
				data-chip-kind="mention"
				data-mention-type={FeedPostMention.name}
			/>
		}
		tooltip={label}
	>
		{`@${label}`}
	</WithTooltip>
);

export function mentionFeedPosts(self: FacetSelf) {
	const page: MentionTypePage<Subject> = {
		title: messages.message("mentionFeedPosts"),
		icon: ForumIcon,
		source: FeedPostSource,
		chip: FeedPostChip,
		open: ({ postId }, _label, where) => ({
			kind: "target",
			target: { kind: "workspace", workspace: where.workspace },
			to: {
				kind: "app",
				app: FeedApp,
				piece: feedRoute.format({ kind: "post", postId }),
			},
		}),
		describe: () => messages.message("mentionFeedPost"),
	};
	mentionType(self, FeedPostMention, page);
}
