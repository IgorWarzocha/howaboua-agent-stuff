import {
	type ChangeEventHandler,
	type FocusEventHandler,
	type KeyboardEventHandler,
	type MouseEventHandler,
	type RefObject,
	useMemo,
} from "react";
import styles from "./composer.module.css";

const CODE_SEGMENT_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
const MENTION_TOKEN_RE = /(?<=^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{1,32})/g;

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

export function extractMentionHandles(text: string): Set<string> {
	const handles = new Set<string>();
	if (!text.includes("@")) return handles;
	const parts = text.split(CODE_SEGMENT_RE);
	for (let i = 0; i < parts.length; i += 2) {
		const part = parts[i] ?? "";
		for (const match of part.matchAll(MENTION_TOKEN_RE)) {
			const handle = (match[1] ?? "").toLowerCase().replace(/[._-]+$/, "");
			if (handle) handles.add(handle);
		}
	}
	return handles;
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

	const parts = text.split(CODE_SEGMENT_RE);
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
	const hasText = value.length > 0;

	return (
		<div
			className={styles["textareaStage"]}
			data-compact={compact || undefined}
		>
			<div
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
				placeholder={placeholder}
				ref={textareaRef}
				rows={1}
				value={value}
			/>
		</div>
	);
}
