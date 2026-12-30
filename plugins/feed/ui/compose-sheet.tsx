import { Drawer, Modal } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import { Composer } from "./composer.tsx";
import { type ComposeMode, useFeed } from "./context.tsx";
import { webMessages } from "./messages.ts";
import styles from "./composer.module.css";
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
						<Drawer.Popup className={styles["sheetPopup"]}>
							<div className={styles["sheetHeader"]}>
								<Drawer.Title>{title}</Drawer.Title>
								<TipIconButton label={t("close")} onClick={onClose}>
									<CloseIcon />
								</TipIconButton>
							</div>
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
					<Modal.Popup className={styles["modalPopup"]}>
						<div className={styles["sheetHeader"]}>
							<Modal.Title>{title}</Modal.Title>
							<TipIconButton label={t("close")} onClick={onClose}>
								<CloseIcon />
							</TipIconButton>
						</div>
						<Modal.Body>{body}</Modal.Body>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
