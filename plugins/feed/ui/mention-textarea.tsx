import {
	type ChangeEventHandler,
	type FocusEventHandler,
	type KeyboardEventHandler,
	type MouseEventHandler,
	type RefObject,
	useMemo,
	useRef,
} from "react";
import { splitFeedText, MENTION_TOKEN_RE } from "../mention-text.ts";
import styles from "./composer.module.css";

export function findMentionQuery(
	text: string,
	caret: number,
): { readonly start: number; readonly query: string } | null {
	const before = text.slice(0, caret);
	const match =
		/(^|[\s([{"'])@([\p{L}\p{N}._-](?:[\p{L}\p{N}._ -]{0,98}[\p{L}\p{N}._-])?|)$/u.exec(
			before,
		);
	if (!match) return null;
	const query = match[2] ?? "";
	return { start: before.length - query.length - 1, query };
}

type TextSegment = {
	readonly text: string;
	readonly isMention: boolean;
};

function segmentComposerMentions(
	text: string,
	knownHandles: ReadonlySet<string>,
): readonly TextSegment[] {
	if (!text || knownHandles.size === 0 || !text.includes("@")) {
		return [{ text, isMention: false }];
	}
	const segments: TextSegment[] = [];
	const push = (chunk: string, isMention: boolean) => {
		if (!chunk) return;
		const last = segments[segments.length - 1];
		if (last && last.isMention === isMention) {
			segments[segments.length - 1] = {
				text: last.text + chunk,
				isMention,
			};
			return;
		}
		segments.push({ text: chunk, isMention });
	};

	const parts = splitFeedText(text);
	for (let i = 0; i < parts.length; i += 1) {
		const part = parts[i] ?? "";
		if (!part) continue;
		if (i % 2 === 1) {
			push(part, false);
			continue;
		}
		let cursor = 0;
		for (const match of part.matchAll(MENTION_TOKEN_RE)) {
			const start = match.index ?? 0;
			const raw = match[1] ?? "";
			const handle = raw.replace(/[._-]+$/, "");
			if (!handle || !knownHandles.has(handle.toLowerCase())) continue;
			if (start > cursor) push(part.slice(cursor, start), false);
			const end = start + 1 + handle.length;
			push(part.slice(start, end), true);
			cursor = end;
		}
		if (cursor < part.length) push(part.slice(cursor), false);
	}
	return segments;
}

export function MentionTextarea({
	listId,
	activeId,
	ariaLabel,
	compact,
	disabled = false,
	knownHandles,
	maxLength,
	onChange,
	onClick,
	onFocus,
	onKeyDown,
	onKeyUp,
	placeholder,
	textareaRef,
	value,
}: {
	readonly listId: string;
	readonly activeId: string | undefined;
	readonly ariaLabel: string;
	readonly compact: boolean;
	readonly disabled?: boolean;
	readonly knownHandles: ReadonlySet<string>;
	readonly maxLength: number;
	readonly onChange: ChangeEventHandler<HTMLTextAreaElement>;
	readonly onClick: MouseEventHandler<HTMLTextAreaElement>;
	readonly onFocus: FocusEventHandler<HTMLTextAreaElement>;
	readonly onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
	readonly onKeyUp: KeyboardEventHandler<HTMLTextAreaElement>;
	readonly placeholder: string;
	readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
	readonly value: string;
}) {
	const segments = useMemo(
		() => segmentComposerMentions(value, knownHandles),
		[value, knownHandles],
	);
	const mirror = useRef<HTMLDivElement>(null);
	const hasText = value.length > 0;

	return (
		<div
			className={styles["textareaStage"]}
			data-compact={compact || undefined}
		>
			<div
				ref={mirror}
				aria-hidden="true"
				className={styles["textareaHighlight"]}
				data-compact={compact || undefined}
			>
				{hasText
					? segments.map((segment, index) =>
							segment.isMention ? (
								<span className={styles["composerMention"]} key={index}>
									{segment.text}
								</span>
							) : (
								<span key={index}>{segment.text}</span>
							),
						)
					: null}
				{"\u200b"}
			</div>
			<textarea
				aria-autocomplete="list"
				aria-controls={activeId ? listId : undefined}
				aria-activedescendant={activeId}
				aria-haspopup="listbox"
				aria-label={ariaLabel}
				className={styles["textarea"]}
				data-compact={compact || undefined}
				data-has-text={hasText || undefined}
				disabled={disabled}
				maxLength={maxLength}
				onChange={onChange}
				onClick={onClick}
				onFocus={onFocus}
				onKeyDown={onKeyDown}
				onKeyUp={onKeyUp}
				onScroll={(event) => {
					if (mirror.current)
						mirror.current.scrollTop = event.currentTarget.scrollTop;
				}}
				placeholder={placeholder}
				ref={textareaRef}
				rows={1}
				value={value}
			/>
		</div>
	);
}
