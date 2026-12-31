import { createPortal } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./reactions.module.css";

export const EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

// Roam keys a run by its preceding row. Never search past another visible entry.
function messageBefore(answer: Element, changes: MutationObserver) {
	function previous(element: Element) {
		const row = element.previousElementSibling;
		if (row) changes.observe(row, { childList: true });
		return row;
	}
	let row = previous(answer);
	while (row?.matches('[data-row-key^="e:"]:empty')) row = previous(row);
	if (row?.matches('[data-row-key^="act:"]')) {
		const message = previous(row);
		if (
			!message ||
			row.getAttribute("data-row-key") !==
				"act:" + message.getAttribute("data-row-key")
		)
			return null;
		row = message;
	}
	return row?.matches('[data-row-key^="e:"]') &&
		row.querySelector(
			':scope > :is([data-transcript-user="own"], [data-transcript-user="person"])',
		)
		? row
		: null;
}

export function EmojiReply({ emoji }: { emoji: string }) {
	const marker = useRef<HTMLSpanElement>(null);
	const [target, setTarget] = useState<Element | null>(null);
	useLayoutEffect(() => {
		const answer = marker.current?.closest("[data-row-key]");
		const list = answer?.parentElement;
		if (!answer || !list) return;
		// Watch virtual row mounts and the candidate rows' direct children,
		// not streaming text and tool output throughout the transcript.
		const update = () => {
			changes.disconnect();
			changes.observe(list, { childList: true });
			setTarget(messageBefore(answer, changes));
		};
		const changes = new MutationObserver(update);
		update();
		return () => changes.disconnect();
	}, []);
	return (
		<>
			<span
				ref={marker}
				hidden
				className={target ? styles["attached"] : undefined}
			/>
			{target &&
				createPortal(<span className={styles["badge"]}>{emoji}</span>, target)}
		</>
	);
}
