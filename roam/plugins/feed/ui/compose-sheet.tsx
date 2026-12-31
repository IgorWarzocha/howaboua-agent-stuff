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

// Mobile browsers can shrink just the visual viewport when the keyboard opens.
function fitKeyboard(viewport: HTMLDivElement | null) {
	const visible = window.visualViewport;
	if (!visible || !viewport) return;
	const fit = () => {
		viewport.style.top = visible.offsetTop + "px";
		viewport.style.height = visible.height + "px";
		viewport.style.setProperty("--feed-visible-height", visible.height + "px");
		const field = document.activeElement;
		if (field instanceof HTMLTextAreaElement && viewport.contains(field))
			field.scrollIntoView({ block: "nearest" });
	};
	fit();
	visible.addEventListener("resize", fit);
	visible.addEventListener("scroll", fit);
	return () => {
		visible.removeEventListener("resize", fit);
		visible.removeEventListener("scroll", fit);
	};
}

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
	function resumeDraft() {
		const field = popup.current?.querySelector("textarea");
		if (field) field.setSelectionRange(field.value.length, field.value.length);
		return field;
	}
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
					<Drawer.Viewport ref={fitKeyboard}>
						<Drawer.Popup
							className={styles["sheetPopup"]}
							initialFocus={resumeDraft}
							ref={popup}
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
						initialFocus={resumeDraft}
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
