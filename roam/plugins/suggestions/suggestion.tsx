// The draft under the message box, while the box is empty.
import { Button, IconButton } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type {
	ComposerButtonProps,
	SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { SuggestionSession } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./suggestions.module.css";

type Props = SessionPartProps & Pick<ComposerButtonProps, "focus" | "insert">;

export function Suggestion({ conversation, focus, insert, session }: Props) {
	const { t } = useMessages(messages);
	const hold = useHeld(SuggestionSession, { session, conversation }, ["draft"]);
	const draft = hold.kind === "ready" ? hold.held.data.draft : "";
	const [done, setDone] = useState("");
	const place = useRef<HTMLDivElement>(null);
	const visible = draft !== "" && draft !== done;

	useEffect(() => {
		if (!visible) return;
		/** The message box an event is in, when it is the one above this row. */
		const boxOf = (target: EventTarget | null) => {
			const box =
				target instanceof Element && target.closest("[data-composer]");
			return box && box.nextElementSibling?.contains(place.current)
				? box
				: undefined;
		};
		const empty = (box: Element) => {
			const field = box.querySelector("textarea, [contenteditable=true]");
			return field instanceof HTMLTextAreaElement
				? field.value === ""
				: !field?.textContent?.trim();
		};
		const typed = ({ target }: Event) => {
			const box = boxOf(target);
			if (box && !empty(box)) setDone(draft);
		};
		const key = (event: KeyboardEvent) => {
			if (event.isComposing || event.defaultPrevented) return;
			const box = boxOf(event.target);
			if (!box || !empty(box)) return;
			if (event.key === "ArrowRight") {
				event.preventDefault();
				insert(draft);
				setDone(draft);
			} else if (event.key === "Escape") setDone(draft);
		};
		window.addEventListener("input", typed);
		window.addEventListener("keydown", key);
		return () => {
			window.removeEventListener("input", typed);
			window.removeEventListener("keydown", key);
		};
	}, [draft, insert, visible]);

	return (
		<div className={styles["row"]} hidden={!visible} ref={place}>
			{visible ? (
				<>
					<Button
						aria-label={`${t("use")}: ${draft}`}
						hierarchy="tertiary"
						onClick={() => {
							insert(draft);
							setDone(draft);
							focus();
						}}
						title={draft}
					>
						<span className={styles["draft"]}>{draft}</span>
					</Button>
					<IconButton
						aria-label={t("dismiss")}
						hierarchy="tertiary"
						onClick={() => setDone(draft)}
					>
						<CloseIcon />
					</IconButton>
				</>
			) : null}
		</div>
	);
}
