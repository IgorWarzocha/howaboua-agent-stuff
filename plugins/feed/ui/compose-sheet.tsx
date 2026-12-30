import { Drawer, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import { messages } from "../messages.ts";
import { Composer } from "./composer.tsx";
import { type ComposeMode, useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./composer.module.css";
import { ReplySource } from "./reply-source.tsx";
import { TipIconButton } from "./tooltip-button.tsx";

export function ComposeSheet({
	mode,
	onClose,
}: {
	readonly mode: ComposeMode | null;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const narrow = useNarrowViewport();
	const popup = useRef<HTMLDivElement>(null);
	const { canParticipate } = useFeed();
	const workspace =
		mode?.kind === "new"
			? (mode.workspace ?? null)
			: (mode?.post.workspace ?? null);
	if (mode && !canParticipate(workspace)) return null;
	const open = mode !== null;

	const title =
		mode?.kind === "reply"
			? coreT("reply")
			: mode?.kind === "quote"
				? coreT("quote")
				: t("compose");

	const reply = mode?.kind === "reply" ? mode.post : null;
	const Title = narrow ? Drawer.Title : Modal.Title;
	const header = (
		<div className={reply ? styles["replyHeader"] : styles["sheetHeader"]}>
			<Title className={reply ? styles["hiddenTitle"] : undefined}>
				{title}
			</Title>
			<TipIconButton
				className={reply ? styles["replyClose"] : undefined}
				label={t("close")}
				onClick={onClose}
			>
				<CloseIcon />
			</TipIconButton>
			{reply ? <ReplySource post={reply} /> : null}
		</div>
	);

	const body = mode ? (
		<Composer
			onPosted={onClose}
			persistDraft={mode.kind === "new"}
			{...(mode.kind === "quote" ? { quoteOf: mode.post } : {})}
			{...(mode.kind === "reply" ? { replyTo: mode.post } : {})}
			workspace={workspace}
		/>
	) : null;

	if (narrow) {
		return (
			<Drawer.Root
				onOpenChange={(next) => {
					if (!next) onClose();
				}}
				open={open}
			>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup
							className={styles["sheetPopup"]}
							data-reply={reply ? true : undefined}
						>
							{header}
							{body}
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		);
	}

	return (
		<Modal.Root
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			open={open}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup
						className={styles["modalPopup"]}
						data-reply={reply ? true : undefined}
						initialFocus={
							reply ? () => popup.current?.querySelector("textarea") : undefined
						}
						ref={popup}
					>
						{header}
						<Modal.Body>{body}</Modal.Body>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
