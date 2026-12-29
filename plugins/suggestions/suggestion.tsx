import { Button, Composer, IconButton } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	CloseIcon,
	createPortal,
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
	const hold = useHeld(SuggestionSession, { session, conversation }, ["draft"]);
	const draft = hold.kind === "ready" ? hold.held.data.draft : "";
	return draft ? (
		<Preview
			key={JSON.stringify([session, conversation, draft])}
			draft={draft}
			focus={focus}
			insert={insert}
		/>
	) : null;
}

function Preview({
	draft,
	focus,
	insert,
}: Pick<Props, "focus" | "insert"> & { draft: string }) {
	const { t } = useMessages(messages);
	const { empty, disabled, readOnly } = Composer.useStatus();
	const [done, setDone] = useState(false);
	const place = useRef<HTMLDivElement>(null);
	const [field, setField] = useState<HTMLElement>();
	const visible = empty && !disabled && !readOnly && !done;

	// The below slot stays available on phones, where controls can move into More.
	// Once we find the prompt, React moves only our preview, never the editor.
	const locate = (node: HTMLDivElement | null) => {
		place.current = node;
		if (!node || field) return;
		const panel = node.closest("[data-composer-below]")?.previousElementSibling;
		if (panel?.matches("[data-composer]"))
			setField(panel.querySelector<HTMLElement>("[data-message]") ?? undefined);
	};

	useEffect(() => {
		if (!visible || !field) return;
		const key = (event: KeyboardEvent) => {
			if (
				event.target !== field ||
				event.defaultPrevented ||
				event.isComposing ||
				event.keyCode === 229 ||
				event.repeat ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				!field.matches(
					"[data-empty]:not([data-popup-open],[data-composing])",
				) ||
				!place.current?.getClientRects().length
			)
				return;
			if (event.key === "ArrowRight" || event.key === "Tab") {
				event.preventDefault();
				insert(draft);
				setDone(true);
			} else if (event.key === "Escape") setDone(true);
		};
		const composing = () => setDone(true);
		field.addEventListener("compositionstart", composing);
		window.addEventListener("keydown", key);
		return () => {
			field.removeEventListener("compositionstart", composing);
			window.removeEventListener("keydown", key);
		};
	}, [draft, field, insert, visible]);

	if (!empty && !done) setDone(true);
	if (!visible) return null;
	const group = field?.closest("[data-composer-field]");
	const inline =
		group &&
		CSS.supports("anchor-scope: --draft") &&
		CSS.supports("top: anchor(top)");
	const preview = (
		<div className={inline ? styles["ghost"] : styles["row"]} ref={locate}>
			<Button
				aria-label={`${t("use")}: ${draft}`}
				aria-keyshortcuts="Tab ArrowRight"
				hierarchy="tertiary"
				onClick={() => {
					insert(draft);
					setDone(true);
					focus();
				}}
				title={draft}
			>
				<span className={styles["draft"]}>{draft}</span>
				{inline && (
					<span className={styles["accept"]}>
						<CheckIcon />
					</span>
				)}
			</Button>
			<IconButton
				aria-label={t("dismiss")}
				hierarchy="tertiary"
				onClick={() => {
					setDone(true);
					focus();
				}}
				title={t("dismiss")}
			>
				<CloseIcon />
			</IconButton>
		</div>
	);
	return inline ? createPortal(preview, group) : preview;
}
