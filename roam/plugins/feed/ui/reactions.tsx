import { Popover } from "@earendil-works/elanor-react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { ReactionSummary } from "../contract.ts";
import { useFeed } from "./context.tsx";
import { HeartFilledIcon, HeartIcon, ChevronDownIcon } from "./icons.tsx";
import { webMessages } from "./messages.ts";
import { ReactionCount } from "./reaction-count.tsx";
import styles from "./post.module.css";

const REACTION_PALETTE = [
	"❤️",
	"🔥",
	"👀",
	"🎉",
	"🚀",
	"🤯",
	"😂",
	"👍",
] as const;

export function PostReactions({
	canParticipate,
	postId,
	reactions: initialReactions,
}: {
	readonly canParticipate: boolean;
	readonly postId: string;
	readonly reactions: readonly ReactionSummary[];
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld } = useFeed();
	const action = useAction(apiHeld);
	const [override, setOverride] = useState<{
		readonly postId: string;
		readonly base: readonly ReactionSummary[];
		readonly reactions: readonly ReactionSummary[];
	} | null>(null);
	const [pickerOpen, setPickerOpen] = useState(false);

	const reactions =
		override?.postId === postId && override.base === initialReactions
			? override.reactions
			: initialReactions;

	const toggle = async (emoji: string) => {
		setPickerOpen(false);
		const res = await action.overlap((ctx) =>
			api.toggleReact({ postId, emoji }, ctx),
		);
		if (res.kind === "done") {
			setOverride({
				postId,
				base: initialReactions,
				reactions: res.value.reactions,
			});
		}
	};

	const heart = reactions.find((r) => r.emoji === "❤️");
	const heartMine = heart?.mine ?? false;
	const choices = new Set([
		...REACTION_PALETTE,
		...reactions.map((r) => r.emoji),
	]);
	return (
		<span className={styles["reactionGroup"]}>
			{canParticipate && (
				<>
					<HeartButton
						mine={heartMine}
						onLike={() => void toggle("❤️")}
						openPicker={() => setPickerOpen(true)}
					/>
					<Popover.Root modal onOpenChange={setPickerOpen} open={pickerOpen}>
						<Popover.Trigger
							aria-label={t("react")}
							className={styles["pickerTrigger"]}
							title={t("react")}
						>
							<ChevronDownIcon size={17} />
						</Popover.Trigger>
						<Popover.Portal>
							<Popover.Positioner side="top" sideOffset={6}>
								<Popover.Popup
									aria-label={t("react")}
									className={styles["emojiPicker"]}
								>
									{[...choices].map((emoji) => {
										const active = reactions.some(
											(r) => r.emoji === emoji && r.mine,
										);
										return (
											<button
												aria-pressed={active}
												className={styles["emojiChoice"]}
												data-active={active || undefined}
												key={emoji}
												onClick={() => void toggle(emoji)}
												type="button"
											>
												{emoji}
											</button>
										);
									})}
								</Popover.Popup>
							</Popover.Positioner>
						</Popover.Portal>
					</Popover.Root>
				</>
			)}
			{reactions.length > 0 && (
				<ReactionCount postId={postId} reactions={reactions} />
			)}
		</span>
	);
}

function HeartButton({
	mine,
	onLike,
	openPicker,
}: {
	mine: boolean;
	onLike: () => void;
	openPicker: () => void;
}) {
	const { t } = useMessages(webMessages);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const held = useRef(false);
	const cancel = () => clearTimeout(timer.current);
	useEffect(() => cancel, []);
	return (
		<button
			type="button"
			className={styles["heartReaction"]}
			aria-pressed={mine}
			aria-label={t("like")}
			title={t("like")}
			onPointerDown={(event) => {
				if (!event.isPrimary || event.button !== 0) return;
				cancel();
				held.current = false;
				timer.current = setTimeout(() => {
					held.current = true;
					openPicker();
				}, 450);
			}}
			onPointerLeave={cancel}
			onPointerUp={cancel}
			onPointerCancel={cancel}
			onContextMenu={(event) => {
				event.preventDefault();
				cancel();
				held.current = true;
				openPicker();
			}}
			onClick={(event) => {
				if (!held.current || event.detail === 0) onLike();
			}}
		>
			{mine ? <HeartFilledIcon size={17} /> : <HeartIcon size={17} />}
		</button>
	);
}
