import {
	type KeyboardEvent,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { Actor, MentionGroup } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import styles from "./composer.module.css";

export type MentionSuggestion =
	| { readonly kind: "actor"; readonly actor: Actor }
	| { readonly kind: "group"; readonly group: MentionGroup };

export function useMentionMenu(
	mentionSuggestions: readonly MentionSuggestion[],
	insertMention: (item: MentionSuggestion) => void,
	dismiss: () => void,
) {
	const listId = useId();
	const [mentionIndex, setMentionIndex] = useState(0);
	const activeRow = useRef<HTMLButtonElement>(null);
	const collidingMentionHandles = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of mentionSuggestions) {
			if (item.kind !== "actor") continue;
			const h = item.actor.handle.toLowerCase();
			counts.set(h, (counts.get(h) ?? 0) + 1);
		}
		return new Set(
			[...counts.entries()].filter(([, n]) => n > 1).map(([h]) => h),
		);
	}, [mentionSuggestions]);

	const activeMentionIndex =
		mentionSuggestions.length > 0
			? Math.min(mentionIndex, mentionSuggestions.length - 1)
			: 0;

	useLayoutEffect(() => {
		activeRow.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [activeMentionIndex, mentionSuggestions.length]);

	function pick(item: MentionSuggestion) {
		setMentionIndex(0);
		insertMention(item);
	}

	function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
		const count = mentionSuggestions.length;
		if (!count || event.nativeEvent.isComposing) return false;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setMentionIndex((activeMentionIndex + step + count) % count);
			return true;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			dismiss();
			return true;
		}
		if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
			return false;
		if (event.key !== "Enter" && event.key !== "Tab") return false;
		const picked = mentionSuggestions[activeMentionIndex];
		if (!picked) return false;
		event.preventDefault();
		pick(picked);
		return true;
	}

	// A native select would take focus from the multiline editor and cannot
	// render our actor rows. Keep focus and active-descendant on the textarea.
	const menu = mentionSuggestions.length ? (
		// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
		<div id={listId} role="listbox" className={styles["mentionPopover"]}>
			{mentionSuggestions.map((item, idx) => {
				const actor = item.kind === "actor" ? item.actor : null;
				const entry = item.kind === "actor" ? item.actor : item.group;
				const active = idx === activeMentionIndex;
				return (
					<button
						// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
						role="option"
						aria-selected={active}
						id={listId + "-" + idx}
						className={styles["mentionItem"]}
						data-active={active || undefined}
						key={item.kind === "actor" ? item.actor.id : item.group.id}
						onClick={() => pick(item)}
						onMouseDown={(event) => event.preventDefault()}
						onMouseMove={() => setMentionIndex(idx)}
						ref={active ? activeRow : null}
						type="button"
					>
						{actor ? (
							<ActorAvatar actor={actor} size={24} />
						) : (
							<span aria-hidden="true" className={styles["mentionGroupBadge"]}>
								@
							</span>
						)}
						<span className={styles["mentionName"]}>{entry.name}</span>
						<span className={styles["mentionHandle"]}>
							@{entry.handle}
							{actor && collidingMentionHandles.has(actor.handle.toLowerCase())
								? ` · ${actor.kind}`
								: ""}
						</span>
						{item.kind === "group" ? (
							<span className={styles["mentionMeta"]}>{item.group.count}</span>
						) : null}
					</button>
				);
			})}
		</div>
	) : null;
	return {
		listId,
		activeId: menu ? listId + "-" + activeMentionIndex : undefined,
		menu,
		handleKey,
		reset: () => setMentionIndex(0),
	};
}
