import { Tooltip } from "@earendil-works/elanor-react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useFeed, useFeedRevision } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

type Target = { postId: string; emoji: string };

function Names({ postId, emoji }: Target) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld } = useFeed();
	const { overlap } = useAction(apiHeld);
	const [names, setNames] = useState<string[]>();
	useEffect(() => {
		let active = true;
		void overlap((ctx) => api.reactionNames({ postId, emoji }, ctx)).then(
			(result) => {
				if (!active) return;
				setNames(
					result.kind === "done"
						? result.value.map(({ name, handle }) =>
								name ? name + " @" + handle : "@" + handle,
							)
						: [],
				);
			},
		);
		return () => {
			active = false;
		};
	}, [api, overlap, postId, emoji]);
	return (
		<div aria-live="polite" className={styles["reactionNames"]}>
			{names === undefined
				? t("loading")
				: names.length
					? names.map((name) => <div key={name}>{name}</div>)
					: t("namesUnavailable")}
		</div>
	);
}

function LiveNames(target: Target) {
	const revision = useFeedRevision();
	return (
		<Names
			key={[target.postId, target.emoji, revision].join(":")}
			{...target}
		/>
	);
}

export function ReactionButton({
	postId,
	emoji,
	onClick,
	...props
}: Target & ComponentProps<"button">) {
	const [open, setOpen] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const held = useRef(false);
	const cancel = () => clearTimeout(timer.current);
	useEffect(() => cancel, []);
	return (
		<Tooltip.Root open={open} onOpenChange={setOpen}>
			<Tooltip.Trigger
				render={
					<button
						{...props}
						type="button"
						onPointerDown={(event) => {
							cancel();
							held.current = false;
							if (event.pointerType === "touch") {
								timer.current = setTimeout(() => {
									held.current = true;
									setOpen(true);
								}, 500);
							}
						}}
						onPointerUp={cancel}
						onPointerCancel={cancel}
						onPointerLeave={cancel}
						onContextMenu={(event) => event.preventDefault()}
						aria-pressed={onClick ? props["aria-pressed"] : undefined}
						onClick={onClick ?? (() => setOpen(true))}
						onClickCapture={(event) => {
							if (held.current && event.detail !== 0) {
								event.stopPropagation();
								held.current = false;
							}
						}}
					/>
				}
			/>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>
						{open && <LiveNames postId={postId} emoji={emoji} />}
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
