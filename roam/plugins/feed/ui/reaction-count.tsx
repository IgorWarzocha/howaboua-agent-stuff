import { Popover } from "@earendil-works/elanor-react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { useFeed, useFeedRevision } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";
import type { ReactionSummary } from "../contract.ts";
import { formatCount } from "./format.ts";

type Summary = { postId: string; reactions: readonly ReactionSummary[] };

function Names({ postId, reactions }: Summary) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld } = useFeed();
	const { overlap } = useAction(apiHeld);
	const [names, setNames] = useState<Map<string, string[]>>();
	useEffect(() => {
		let active = true;
		void overlap((ctx) => api.reactionNames({ postId }, ctx)).then((result) => {
			if (!active) return;
			const groups = new Map<string, string[]>();
			if (result.kind === "done") {
				for (const { name, handle, emojis } of result.value) {
					for (const emoji of emojis) {
						const group = groups.get(emoji) ?? [];
						group.push(name ? name + " @" + handle : "@" + handle);
						groups.set(emoji, group);
					}
				}
			}
			setNames(groups);
		});
		return () => {
			active = false;
		};
	}, [api, overlap, postId]);
	if (!names) return t("loading");
	return reactions.map(({ emoji, count }) => (
		<div className={styles["reactionRow"]} key={emoji}>
			<span>
				{emoji} {formatCount(count)}
			</span>
			<div>
				{names.get(emoji)?.map((name) => <div key={name}>{name}</div>) ??
					t("namesUnavailable")}
			</div>
		</div>
	));
}

function Breakdown(props: Summary) {
	const revision = useFeedRevision();
	return <Names key={revision} {...props} />;
}

export function ReactionCount({ postId, reactions }: Summary) {
	const { t } = useMessages(webMessages);
	const [open, setOpen] = useState(false);
	const count = formatCount(reactions.reduce((sum, r) => sum + r.count, 0));
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			<Popover.Trigger
				openOnHover
				className={styles["reactionCount"]}
				aria-label={t("reactions") + " " + count}
			>
				<span aria-hidden="true">
					{reactions
						.slice(0, 2)
						.map((r) => r.emoji)
						.join("")}
				</span>
				{count}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="top" sideOffset={6}>
					<Popover.Popup
						aria-live="polite"
						aria-label={t("reactions")}
						className={styles["reactionNames"]}
					>
						{open && <Breakdown postId={postId} reactions={reactions} />}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
