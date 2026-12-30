import {
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	type Actor,
	MAX_POST_TEXT,
	type MentionGroup,
	type Post,
} from "../contract.ts";
import { RESERVED_MENTION_GROUP_HANDLES } from "../mention-groups.ts";
import { extractMentionHandles, trimPostText } from "../mention-text.ts";
import { ActorAvatar } from "./avatar.tsx";
import composerStyles from "./composer.module.css";
import { useFeed } from "./context.tsx";
import { findMentionQuery, MentionTextarea } from "./mention-textarea.tsx";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

export function PostEditor({
	post,
	onCancel,
	onSaved,
}: {
	readonly post: Post;
	readonly onCancel: () => void;
	readonly onSaved: (updated: Post) => void;
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld, directory, meActorId, notifyChanged } = useFeed();
	const saveAction = useAction(apiHeld);

	const [text, setText] = useState(post.text);
	const [caret, setCaret] = useState(post.text.length);
	const [mentionIndex, setMentionIndex] = useState(0);
	const [dismissedMentionAt, setDismissedMentionAt] = useState<number | null>(
		null,
	);
	const [pickedMentions, setPickedMentions] = useState<
		readonly { readonly handle: string; readonly actorId: string }[]
	>([]);
	const [mentionGroups, setMentionGroups] = useState<readonly MentionGroup[]>(
		[],
	);
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, []);

	const knownHandles = useMemo(() => {
		const handles = new Set<string>(RESERVED_MENTION_GROUP_HANDLES);
		for (const actor of directory.actors) {
			handles.add(actor.handle.toLowerCase());
		}
		for (const group of mentionGroups) {
			handles.add(group.handle.toLowerCase());
		}
		return handles;
	}, [directory.actors, mentionGroups]);

	const mention = useMemo(() => findMentionQuery(text, caret), [text, caret]);
	const mentionDismissed =
		mention !== null && dismissedMentionAt === mention.start;
	const mentionOpen = mention !== null && !mentionDismissed;
	const { reload: reloadDirectory } = directory;
	const { overlap: loadGroups, error: groupsError } = useAction(apiHeld);
	useEffect(() => {
		if (mentionOpen) reloadDirectory();
	}, [mentionOpen, reloadDirectory]);
	useEffect(() => {
		let cancelled = false;
		void loadGroups(async (ctx) => {
			const groups = await api.mentionGroups(
				post.workspace ? { workspace: post.workspace } : {},
				ctx,
			);
			if (!cancelled) setMentionGroups(groups);
		});
		return () => {
			cancelled = true;
		};
	}, [api, loadGroups, mentionOpen, post.workspace]);

	type MentionSuggestion =
		| { readonly kind: "actor"; readonly actor: Actor }
		| { readonly kind: "group"; readonly group: MentionGroup };

	const mentionSuggestions = useMemo<readonly MentionSuggestion[]>(() => {
		if (!mention || mentionDismissed) return [];
		const q = mention.query.toLowerCase();
		const matchingGroups: MentionSuggestion[] = mentionGroups
			.filter(
				(group) =>
					!q ||
					group.handle.toLowerCase().includes(q) ||
					group.name.toLowerCase().includes(q) ||
					group.description.toLowerCase().includes(q),
			)
			.map((group) => ({ kind: "group", group }));
		const matchingActors: MentionSuggestion[] = directory.actors
			.filter(
				(actor) =>
					!q ||
					actor.handle.toLowerCase().includes(q) ||
					actor.name.toLowerCase().includes(q),
			)
			.sort((a, b) => {
				const aMe = a.id === meActorId ? 1 : 0;
				const bMe = b.id === meActorId ? 1 : 0;
				return aMe - bMe;
			})
			.map((actor) => ({ kind: "actor", actor }));
		return q
			? [...matchingGroups, ...matchingActors]
			: [...matchingActors, ...matchingGroups];
	}, [directory.actors, meActorId, mention, mentionDismissed, mentionGroups]);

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

	const insertMention = (item: MentionSuggestion) => {
		if (!mention) return;
		const handle =
			item.kind === "actor" ? item.actor.handle : item.group.handle;
		const handleLower = handle.toLowerCase();
		const beforeMention = `${text.slice(0, mention.start)}${text.slice(caret)}`;
		const alreadyPresent =
			extractMentionHandles(beforeMention).has(handleLower);
		const next = `${text.slice(0, mention.start)}@${handle} ${text.slice(caret)}`;
		setText(next);
		if (item.kind === "actor") {
			const actorId = item.actor.id;
			setPickedMentions((prev) => {
				const base = alreadyPresent
					? prev
					: prev.filter((entry) => entry.handle !== handleLower);
				if (
					base.some(
						(entry) =>
							entry.handle === handleLower && entry.actorId === actorId,
					)
				) {
					return base;
				}
				return [...base, { handle: handleLower, actorId }];
			});
		} else {
			setPickedMentions((prev) =>
				prev.filter((entry) => entry.handle !== handleLower),
			);
		}
		const nextCaret = mention.start + handle.length + 2;
		setCaret(nextCaret);
		setMentionIndex(0);
		setDismissedMentionAt(null);
		requestAnimationFrame(() => {
			textareaRef.current?.focus();
			textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
		});
	};

	const trimmed = trimPostText(text);
	const hasAttachment =
		post.media.length > 0 ||
		Boolean(post.poll) ||
		Boolean(post.card) ||
		Boolean(post.quoteOf);
	const activeHandles = extractMentionHandles(trimmed);
	const mentionedActorIds = [
		...new Set(
			pickedMentions
				.filter((item) => activeHandles.has(item.handle))
				.map((item) => item.actorId),
		),
	];
	const changed =
		trimmed !== trimPostText(post.text) || mentionedActorIds.length > 0;
	const canSave =
		!saveAction.pending && changed && (trimmed.length > 0 || hasAttachment);
	const remainingChars = MAX_POST_TEXT - text.length;

	const save = async () => {
		if (!canSave) return;
		const res = await saveAction.run((ctx) =>
			api.editPost(
				{
					postId: post.id,
					text: trimmed,
					...(mentionedActorIds.length > 0 ? { mentionedActorIds } : {}),
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			notifyChanged();
			onSaved(res.value);
		}
	};

	return (
		<div className={styles["editBox"]}>
			<div className={composerStyles["textareaWrap"]}>
				<MentionTextarea
					ariaLabel={t("edit")}
					compact
					disabled={saveAction.pending}
					knownHandles={knownHandles}
					maxLength={MAX_POST_TEXT}
					onChange={(event) => {
						const value = event.currentTarget.value;
						setText(value);
						setCaret(event.currentTarget.selectionStart ?? value.length);
						setMentionIndex(0);
						setDismissedMentionAt(null);
					}}
					onClick={(event) =>
						setCaret(event.currentTarget.selectionStart ?? text.length)
					}
					onFocus={() => {}}
					onKeyDown={(event) => {
						if (saveAction.pending) return;
						if (
							mentionSuggestions.length > 0 &&
							!event.nativeEvent.isComposing
						) {
							if (event.key === "ArrowDown") {
								event.preventDefault();
								setMentionIndex((i) => (i + 1) % mentionSuggestions.length);
								return;
							}
							if (event.key === "ArrowUp") {
								event.preventDefault();
								setMentionIndex(
									(i) =>
										(i - 1 + mentionSuggestions.length) %
										mentionSuggestions.length,
								);
								return;
							}
							if (
								(event.key === "Enter" && !event.metaKey && !event.ctrlKey) ||
								event.key === "Tab"
							) {
								const picked = mentionSuggestions[activeMentionIndex];
								if (picked) {
									event.preventDefault();
									insertMention(picked);
									return;
								}
							}
							if (event.key === "Escape" && mention) {
								event.preventDefault();
								setDismissedMentionAt(mention.start);
								return;
							}
						}
						if (event.key === "Escape" && !event.nativeEvent.isComposing) {
							event.preventDefault();
							onCancel();
							return;
						}
						if (
							(event.metaKey || event.ctrlKey) &&
							event.key === "Enter" &&
							!event.nativeEvent.isComposing
						) {
							event.preventDefault();
							void save();
						}
					}}
					onKeyUp={(event) =>
						setCaret(event.currentTarget.selectionStart ?? text.length)
					}
					placeholder={t("composerPlaceholder")}
					textareaRef={textareaRef}
					value={text}
				/>

				{!saveAction.pending && mentionSuggestions.length > 0 ? (
					<div className={composerStyles["mentionPopover"]}>
						{mentionSuggestions.map((item, idx) =>
							item.kind === "actor" ? (
								<button
									className={composerStyles["mentionItem"]}
									data-active={idx === activeMentionIndex || undefined}
									key={item.actor.id}
									onClick={() => insertMention(item)}
									onMouseDown={(event) => event.preventDefault()}
									onMouseEnter={() => setMentionIndex(idx)}
									type="button"
								>
									<ActorAvatar actor={item.actor} size={24} />
									<span className={composerStyles["mentionName"]}>
										{item.actor.name}
									</span>
									<span className={composerStyles["mentionHandle"]}>
										@{item.actor.handle}
										{collidingMentionHandles.has(
											item.actor.handle.toLowerCase(),
										)
											? ` · ${item.actor.kind}`
											: ""}
									</span>
								</button>
							) : (
								<button
									className={composerStyles["mentionItem"]}
									data-active={idx === activeMentionIndex || undefined}
									key={item.group.id}
									onClick={() => insertMention(item)}
									onMouseDown={(event) => event.preventDefault()}
									onMouseEnter={() => setMentionIndex(idx)}
									type="button"
								>
									<span
										aria-hidden="true"
										className={composerStyles["mentionGroupBadge"]}
									>
										@
									</span>
									<span className={composerStyles["mentionName"]}>
										{item.group.name}
									</span>
									<span className={composerStyles["mentionHandle"]}>
										@{item.group.handle}
									</span>
									<span className={composerStyles["mentionMeta"]}>
										{item.group.count}
									</span>
								</button>
							),
						)}
					</div>
				) : null}
			</div>

			<div className={styles["editActions"]}>
				{remainingChars <= 400 ? (
					<span
						className={composerStyles["charCount"]}
						data-low={remainingChars <= 50 || undefined}
					>
						{t("charRemaining", remainingChars)}
					</span>
				) : null}
				<button
					className={styles["editCancelBtn"]}
					disabled={saveAction.pending}
					onClick={onCancel}
					type="button"
				>
					{t("cancel")}
				</button>
				<button
					className={composerStyles["submitPill"]}
					disabled={!canSave}
					onClick={() => void save()}
					type="button"
				>
					{t("save")}
				</button>
			</div>

			{saveAction.error ? <ErrorLine text={saveAction.error} /> : null}
			{groupsError ? <ErrorLine text={groupsError} /> : null}
		</div>
	);
}
