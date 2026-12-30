import { Input, Switch } from "@earendil-works/elanor-react";
import {
	type EpochMs,
	type WorkspaceId,
	PI_WORKSPACE,
} from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CalendarMonthIcon,
	CloseIcon,
	ErrorLine,
	ImageIcon,
	PublicIcon,
	useAction,
	useMessages,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ChangeEvent,
	type ClipboardEvent,
	type DragEvent,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	type Actor,
	type LinkAttachment,
	MAX_MEDIA_PER_POST,
	MAX_POST_TEXT,
	type MediaRef,
	type MentionGroup,
	type PollSpec,
	type Post,
} from "../contract.ts";
import { RESERVED_MENTION_GROUP_HANDLES } from "../mention-groups.ts";
import { extractMentionHandles, trimPostText } from "../mention-text.ts";
import { messages } from "../messages.ts";
import {
	DraftDictation,
	type DraftDictationProps,
} from "../shared/roam-voice/dictation.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed } from "./context.tsx";
import { readFileAsBase64 } from "./format.ts";
import { PollIcon } from "./icons.tsx";
import { LinkPreviewCard } from "./link-preview.tsx";
import { findMentionQuery, MentionTextarea } from "./mention-textarea.tsx";
import { webMessages } from "./messages.ts";
import { formatScheduleLabel, ScheduleSheet } from "./schedule-sheet.tsx";
import styles from "./composer.module.css";
import { FeedDraftSlot } from "./slots.ts";
import { TipIconButton } from "./tooltip-button.tsx";

type DraftMedia = {
	readonly ref: MediaRef;
	readonly previewUrl: string;
};

const DAY_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, i) => i);

const COMPOSER_URL_RE = /https?:\/\/[^\s<>()[\]{}"'`]+/i;

function extractComposerUrl(text: string): string | null {
	const match = COMPOSER_URL_RE.exec(text);
	if (!match) return null;
	const cleaned = match[0].replace(/[.,!?;:]+$/g, "");
	try {
		const parsed = new URL(cleaned);
		return parsed.protocol === "http:" || parsed.protocol === "https:"
			? parsed.toString()
			: null;
	} catch {
		return null;
	}
}

function Dictation(props: Omit<DraftDictationProps, "workspace">) {
	const { scopedWorkspace } = useFeed();
	const workspace = scopedWorkspace ?? PI_WORKSPACE;
	return useRegistry(DraftDictation)?.render({ ...props, workspace });
}

export function Composer({
	workspace = null,
	replyTo,
	quoteOf,
	persistDraft = false,
	compact = false,
	placeholder,
	onPosted,
}: {
	readonly workspace?: WorkspaceId | null;
	readonly replyTo?: Post;
	readonly quoteOf?: Post;
	readonly persistDraft?: boolean;
	readonly compact?: boolean;
	readonly placeholder?: string;
	readonly onPosted?: (post: Post) => void;
}) {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const {
		api,
		apiHeld,
		canParticipate,
		directory,
		meActorId,
		personName,
		notifyChanged,
	} = useFeed();
	const submitAction = useAction(apiHeld);
	const uploadAction = useAction(apiHeld);
	const { overlap: runUnfurl } = useAction(apiHeld);

	const [storedDraft, setStoredDraft] = usePageSlot(
		FeedDraftSlot,
		persistDraft ? "global" : "ephemeral",
	);
	const [localText, setLocalText] = useState("");
	const text = persistDraft ? storedDraft : localText;
	const setText = persistDraft ? setStoredDraft : setLocalText;

	const [media, setMediaState] = useState<DraftMedia[]>([]);
	const [pollOpen, setPollOpen] = useState(false);
	const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
	const [pollMulti, setPollMulti] = useState(false);
	const [pollDays, setPollDays] = useState(1);
	const [pollHours, setPollHours] = useState(0);
	const [pollMins, setPollMins] = useState(0);
	const [scheduledFor, setScheduledFor] = useState<EpochMs | null>(null);
	const [scheduleOpen, setScheduleOpen] = useState(false);

	const [shareGlobally, setShareGlobally] = useState(false);
	const canShareGlobally =
		workspace !== null && !replyTo && canParticipate(null);
	const scopeGlobal = canShareGlobally && shareGlobally;
	const [caret, setCaret] = useState(0);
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
	const [dragging, setDragging] = useState(false);
	const [expanded, setExpanded] = useState(!compact);
	const [linkPreview, setLinkPreview] = useState<{
		readonly sourceUrl: string;
		readonly attachment: LinkAttachment;
	} | null>(null);
	const [dismissedUrls, setDismissedUrls] = useState<ReadonlySet<string>>(
		() => new Set(),
	);
	const [unfurlingUrl, setUnfurlingUrl] = useState<string | null>(null);
	const unfurlSeq = useRef(0);
	const dragDepthRef = useRef(0);
	const isExpanded =
		expanded ||
		text.length > 0 ||
		media.length > 0 ||
		pollOpen ||
		scheduledFor !== null ||
		Boolean(linkPreview) ||
		Boolean(quoteOf);

	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const [dictating, setDictating] = useState(false);
	const [unplaced, setUnplaced] = useState("");
	const inserted = useRef<{ text: string; position: number } | undefined>(
		undefined,
	);
	useLayoutEffect(() => {
		if (dictating) return;
		const pending = inserted.current;
		inserted.current = undefined;
		const field = textareaRef.current;
		if (!pending || field?.value !== pending.text) return;
		field.focus();
		field.setSelectionRange(pending.position, pending.position);
	}, [dictating, text]);
	const selection = useRef<
		{ text: string; start: number; end: number } | undefined
	>(undefined);
	function onDictation(active: boolean) {
		const field = textareaRef.current;
		selection.current =
			active && field
				? {
						text: field.value,
						start: field.selectionStart,
						end: field.selectionEnd,
					}
				: undefined;
		setDictating(active);
	}
	function insertDictation(words: string) {
		const range = selection.current;
		if (
			!range ||
			range.text !== text ||
			range.text !== textareaRef.current?.value ||
			text.length - range.end + range.start + words.length > MAX_POST_TEXT
		) {
			setUnplaced(words);
			return;
		}
		const next = text.slice(0, range.start) + words + text.slice(range.end);
		const position = range.start + words.length;
		inserted.current = { text: next, position };
		setText(next);
		setCaret(position);
		setMentionIndex(0);
		setDismissedMentionAt(null);
	}
	const fileInputRef = useRef<HTMLInputElement>(null);
	const mediaRef = useRef<DraftMedia[]>(media);
	const pendingMedia = useRef(0);
	function setMedia(next: DraftMedia[]) {
		mediaRef.current = next;
		setMediaState(next);
	}
	useEffect(() => {
		return () => {
			for (const item of mediaRef.current) URL.revokeObjectURL(item.previewUrl);
		};
	}, []);

	const meActor = useMemo(
		() =>
			directory.actors.find((actor) => actor.id === meActorId) ?? {
				id: meActorId ?? "me",
				kind: "person" as const,
				name: personName ?? "You",
				face: "",
			},
		[directory.actors, meActorId, personName],
	);

	const effectiveWorkspace =
		replyTo?.workspace ?? (scopeGlobal ? null : workspace);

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
	useEffect(() => {
		if (mentionOpen) reloadDirectory();
	}, [mentionOpen, reloadDirectory]);
	useEffect(() => {
		let cancelled = false;
		void runUnfurl(async (ctx) => {
			const groups = await api.mentionGroups(
				effectiveWorkspace ? { workspace: effectiveWorkspace } : {},
				ctx,
			);
			if (!cancelled) setMentionGroups(groups);
		});
		return () => {
			cancelled = true;
		};
	}, [api, effectiveWorkspace, mentionOpen, runUnfurl]);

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

	const uploadFiles = async (incoming: readonly File[]) => {
		// Paste and drop land on the outer composer, outside the inert draft.
		if (submitAction.pending) return;
		const valid = incoming.filter(
			(file) =>
				!file.type ||
				file.type.startsWith("image/") ||
				file.type.startsWith("video/") ||
				file.type.startsWith("audio/"),
		);
		if (valid.length === 0) return;
		setExpanded(true);
		const remaining =
			MAX_MEDIA_PER_POST - mediaRef.current.length - pendingMedia.current;
		const batch = valid.slice(0, remaining);
		pendingMedia.current += batch.length;
		let reserved = batch.length;
		try {
			for (const file of batch) {
				const res = await uploadAction.overlap(async (ctx) => {
					const dataBase64 = await readFileAsBase64(file);
					const ref = await api.uploadMedia(
						{
							workspace: effectiveWorkspace,
							mime: file.type || "image/png",
							alt: "",
							dataBase64,
						},
						ctx,
					);
					return { ref, previewUrl: URL.createObjectURL(file) };
				});
				if (res.kind === "done") {
					setMedia([...mediaRef.current, res.value]);
				}
				pendingMedia.current--;
				reserved--;
			}
		} finally {
			pendingMedia.current -= reserved;
		}
	};

	const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
		const files: File[] = event.target.files
			? Array.from(event.target.files)
			: [];
		event.target.value = "";
		await uploadFiles(files);
	};

	const hasDraggedFiles = (event: DragEvent) =>
		Array.from(event.dataTransfer.types).includes("Files");

	const handleDragEnter = (event: DragEvent) => {
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		if (submitAction.pending) return;
		dragDepthRef.current += 1;
		setDragging(true);
	};

	const handleDragOver = (event: DragEvent) => {
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = submitAction.pending ? "none" : "copy";
	};

	const handleDragLeave = (event: DragEvent) => {
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
		if (dragDepthRef.current === 0) setDragging(false);
	};

	const handleDrop = (event: DragEvent) => {
		if (!hasDraggedFiles(event)) return;
		event.preventDefault();
		dragDepthRef.current = 0;
		setDragging(false);
		const files = Array.from(event.dataTransfer.files);
		if (files.length > 0) void uploadFiles(files);
	};

	const handlePaste = (event: ClipboardEvent) => {
		const items = Array.from(event.clipboardData.items);
		const files = items
			.filter((item) => item.kind === "file")
			.map((item) => item.getAsFile())
			.filter((file): file is File => file !== null);
		if (files.length === 0) return;
		event.preventDefault();
		void uploadFiles(files);
	};

	const removeMedia = (id: string) => {
		const target = mediaRef.current.find((item) => item.ref.id === id);
		if (target) URL.revokeObjectURL(target.previewUrl);
		setMedia(mediaRef.current.filter((item) => item.ref.id !== id));
	};

	const updateAlt = (id: string, alt: string) => {
		setMedia(
			mediaRef.current.map((item) =>
				item.ref.id === id ? { ...item, ref: { ...item.ref, alt } } : item,
			),
		);
	};

	const pollDurationMinutes = useMemo(() => {
		if (pollDays === 7) return 10_080;
		const total = pollDays * 1440 + pollHours * 60 + pollMins;
		return Math.max(5, Math.min(10_080, total));
	}, [pollDays, pollHours, pollMins]);

	const builtPoll = useMemo((): PollSpec | null => {
		if (!pollOpen) return null;
		const cleanOptions = pollOptions
			.map((label) => label.trim())
			.filter(Boolean);
		if (cleanOptions.length < 2) return null;
		return {
			options: cleanOptions.map((label, idx) => ({
				id: `opt-${idx + 1}`,
				label,
			})),
			multi: pollMulti,
			durationMinutes: pollDurationMinutes,
		};
	}, [pollOpen, pollOptions, pollMulti, pollDurationMinutes]);

	const detectedUrl = useMemo(() => extractComposerUrl(text), [text]);
	const activePreview =
		detectedUrl &&
		!dismissedUrls.has(detectedUrl) &&
		linkPreview?.sourceUrl === detectedUrl
			? linkPreview
			: null;
	const showUnfurlLoading =
		Boolean(detectedUrl) &&
		!dismissedUrls.has(detectedUrl!) &&
		!activePreview &&
		unfurlingUrl === detectedUrl;

	useEffect(() => {
		if (!detectedUrl || dismissedUrls.has(detectedUrl)) return;
		if (linkPreview?.sourceUrl === detectedUrl) return;
		const seq = ++unfurlSeq.current;
		const timer = window.setTimeout(() => {
			setUnfurlingUrl(detectedUrl);
			void runUnfurl((ctx) =>
				api.unfurl({ workspace: effectiveWorkspace, url: detectedUrl }, ctx),
			).then((res) => {
				if (unfurlSeq.current !== seq) return;
				setUnfurlingUrl(null);
				if (res.kind === "done" && res.value?.preview) {
					setLinkPreview({
						sourceUrl: detectedUrl,
						attachment: res.value,
					});
				}
			});
		}, 350);
		return () => window.clearTimeout(timer);
	}, [
		api,
		effectiveWorkspace,
		detectedUrl,
		dismissedUrls,
		linkPreview?.sourceUrl,
		runUnfurl,
	]);

	const canSubmit =
		!dictating &&
		!scheduleOpen &&
		!submitAction.pending &&
		!uploadAction.pending &&
		(pollOpen
			? builtPoll !== null
			: text.trim().length > 0 || media.length > 0);

	const submit = async () => {
		if (!canSubmit) return;
		const trimmedText = trimPostText(text);
		const activeHandles = extractMentionHandles(trimmedText);
		const mentionedActorIds = [
			...new Set(
				pickedMentions
					.filter((item) => activeHandles.has(item.handle))
					.map((item) => item.actorId),
			),
		];
		const skipUnfurl = Boolean(detectedUrl && dismissedUrls.has(detectedUrl));
		const composePayload = {
			text: trimmedText,
			workspace: effectiveWorkspace,
			...(replyTo ? { replyTo: replyTo.id } : {}),
			...(quoteOf ? { quoteOf: quoteOf.id } : {}),
			...(media.length > 0 ? { media: media.map((m) => m.ref) } : {}),
			...(builtPoll ? { poll: builtPoll } : {}),
			...(activePreview ? { links: [activePreview.attachment] } : {}),
			...(mentionedActorIds.length > 0 ? { mentionedActorIds } : {}),
			...(skipUnfurl ? { skipUnfurl: true } : {}),
		};
		const resetSubmittedDraft = () => {
			for (const item of media) URL.revokeObjectURL(item.previewUrl);
			setText((current) => (current === text ? "" : current));
			setPickedMentions([]);
			setMedia([]);
			setLinkPreview(null);
			setDismissedUrls(new Set());
			setUnfurlingUrl(null);
			setPollOpen(false);
			setPollOptions(["", ""]);
			setPollMulti(false);
			setPollDays(1);
			setPollHours(0);
			setPollMins(0);
			setScheduledFor(null);
		};
		if (scheduledFor !== null) {
			const res = await submitAction.run((ctx) =>
				api.schedulePost({ input: composePayload, scheduledFor }, ctx),
			);
			if (res.kind === "done") resetSubmittedDraft();
			return;
		}
		const res = await submitAction.run((ctx) =>
			api.compose(composePayload, ctx),
		);
		if (res.kind === "done") {
			resetSubmittedDraft();
			notifyChanged();
			onPosted?.(res.value);
		}
	};

	const remainingChars = MAX_POST_TEXT - text.length;

	return (
		<div
			className={styles["composer"]}
			data-compact={!isExpanded || undefined}
			data-dragging={dragging || undefined}
			onDragEnter={handleDragEnter}
			onDragLeave={handleDragLeave}
			onDragOver={handleDragOver}
			onDrop={handleDrop}
			onPaste={handlePaste}
		>
			<div className={styles["composerAvatar"]}>
				<ActorAvatar actor={meActor} size={40} />
			</div>

			<div className={styles["composerBody"]} inert={submitAction.pending}>
				{replyTo && compact && isExpanded ? (
					<div className={styles["replyContext"]}>
						{t("replyingTo", replyTo.author.handle)}
					</div>
				) : null}

				{scheduledFor !== null ? (
					<div className={styles["scheduleBanner"]}>
						<button
							className={styles["scheduleBannerBtn"]}
							onClick={() => setScheduleOpen(true)}
							type="button"
						>
							<CalendarMonthIcon />
							<span>{t("willSendOn", formatScheduleLabel(scheduledFor))}</span>
						</button>
						<TipIconButton
							label={t("scheduleClear")}
							onClick={() => setScheduledFor(null)}
						>
							<CloseIcon />
						</TipIconButton>
					</div>
				) : null}

				<div className={styles["inlineRow"]}>
					<div className={styles["textareaWrap"]}>
						<MentionTextarea
							ariaLabel={
								placeholder ??
								(pollOpen
									? t("pollQuestion")
									: replyTo
										? t("replyPlaceholder")
										: quoteOf
											? t("quotePlaceholder")
											: t("composerPlaceholder"))
							}
							compact={!isExpanded}
							disabled={submitAction.pending || dictating}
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
							onFocus={() => setExpanded(true)}
							onKeyDown={(event) => {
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
										(event.key === "Enter" &&
											!event.metaKey &&
											!event.ctrlKey) ||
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
								if (
									(event.metaKey || event.ctrlKey) &&
									event.key === "Enter" &&
									!event.nativeEvent.isComposing
								) {
									event.preventDefault();
									void submit();
								}
							}}
							onKeyUp={(event) =>
								setCaret(event.currentTarget.selectionStart ?? text.length)
							}
							placeholder={
								placeholder ??
								(pollOpen
									? t("pollQuestion")
									: replyTo
										? t("replyPlaceholder")
										: quoteOf
											? t("quotePlaceholder")
											: t("composerPlaceholder"))
							}
							textareaRef={textareaRef}
							value={text}
						/>

						{!dictating && mentionSuggestions.length > 0 ? (
							<div className={styles["mentionPopover"]}>
								{mentionSuggestions.map((item, idx) =>
									item.kind === "actor" ? (
										<button
											className={styles["mentionItem"]}
											data-active={idx === activeMentionIndex || undefined}
											key={item.actor.id}
											onClick={() => insertMention(item)}
											onMouseDown={(event) => event.preventDefault()}
											onMouseEnter={() => setMentionIndex(idx)}
											type="button"
										>
											<ActorAvatar actor={item.actor} size={24} />
											<span className={styles["mentionName"]}>
												{item.actor.name}
											</span>
											<span className={styles["mentionHandle"]}>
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
											className={styles["mentionItem"]}
											data-active={idx === activeMentionIndex || undefined}
											key={item.group.id}
											onClick={() => insertMention(item)}
											onMouseDown={(event) => event.preventDefault()}
											onMouseEnter={() => setMentionIndex(idx)}
											type="button"
										>
											<span
												aria-hidden="true"
												className={styles["mentionGroupBadge"]}
											>
												@
											</span>
											<span className={styles["mentionName"]}>
												{item.group.name}
											</span>
											<span className={styles["mentionHandle"]}>
												@{item.group.handle}
											</span>
											<span className={styles["mentionMeta"]}>
												{item.group.count}
											</span>
										</button>
									),
								)}
							</div>
						) : null}
					</div>

					{!isExpanded ? (
						<button
							className={styles["submitPill"]}
							disabled={!canSubmit}
							onClick={() => void submit()}
							type="button"
						>
							{replyTo ? coreT("reply") : coreT("post")}
						</button>
					) : null}
				</div>

				{activePreview?.attachment.preview ? (
					<LinkPreviewCard
						onDismiss={() => {
							setDismissedUrls((prev) => {
								const next = new Set(prev);
								next.add(activePreview.sourceUrl);
								return next;
							});
							setLinkPreview(null);
						}}
						preview={activePreview.attachment.preview}
					/>
				) : showUnfurlLoading ? (
					<div className={styles["unfurlLoading"]}>{t("loading")}</div>
				) : null}

				{media.length > 0 ? (
					<div className={styles["mediaPreviews"]}>
						{media.map((item) => (
							<div className={styles["mediaPreviewItem"]} key={item.ref.id}>
								<img
									alt={item.ref.alt}
									className={styles["mediaPreviewImg"]}
									src={item.previewUrl}
								/>
								<TipIconButton
									className={styles["mediaRemoveBtn"]}
									label={t("removeImage")}
									onClick={() => removeMedia(item.ref.id)}
								>
									<CloseIcon />
								</TipIconButton>
								<Input
									aria-label={t("altText")}
									className={styles["altInput"]}
									onChange={(event) =>
										updateAlt(item.ref.id, event.currentTarget.value)
									}
									placeholder={t("altText")}
									value={item.ref.alt}
								/>
							</div>
						))}
					</div>
				) : null}

				{pollOpen ? (
					<div className={styles["pollCard"]}>
						<div className={styles["pollChoicesSection"]}>
							{pollOptions.map((opt, idx) => {
								const isLast = idx === pollOptions.length - 1;
								return (
									<div className={styles["pollChoiceRow"]} key={idx}>
										<input
											aria-label={t("pollOption", idx + 1)}
											className={styles["pollChoiceInput"]}
											maxLength={120}
											onChange={(event) => {
												const next = [...pollOptions];
												next[idx] = event.currentTarget.value;
												setPollOptions(next);
											}}
											placeholder={t("pollOption", idx + 1)}
											type="text"
											value={opt}
										/>
										{isLast && pollOptions.length < 4 ? (
											<TipIconButton
												className={styles["pollAddBtn"]}
												label={t("addOption")}
												onClick={() => setPollOptions((prev) => [...prev, ""])}
											>
												<AddIcon />
											</TipIconButton>
										) : (
											<span className={styles["pollAddSpacer"]} />
										)}
									</div>
								);
							})}
						</div>

						<div className={styles["pollLengthSection"]}>
							<div className={styles["pollLengthHead"]}>
								<span className={styles["pollLengthTitle"]}>
									{t("pollLength")}
								</span>
								<label className={styles["switchLabel"]}>
									<span>{t("multiSelect")}</span>
									<Switch.Root
										checked={pollMulti}
										onCheckedChange={setPollMulti}
									>
										<Switch.Thumb />
									</Switch.Root>
								</label>
							</div>
							<div className={styles["pollLengthGrid"]}>
								<label className={styles["pollSelectBox"]}>
									<span className={styles["pollSelectLabel"]}>
										{t("pollDays")}
									</span>
									<select
										aria-label={t("pollDays")}
										className={styles["pollSelect"]}
										onChange={(event) => {
											const nextDays = Number(event.currentTarget.value);
											setPollDays(nextDays);
											if (nextDays === 7) {
												setPollHours(0);
												setPollMins(0);
											} else if (
												nextDays === 0 &&
												pollHours === 0 &&
												pollMins < 5
											) {
												setPollMins(5);
											}
										}}
										value={pollDays}
									>
										{DAY_OPTIONS.map((d) => (
											<option key={d} value={d}>
												{d}
											</option>
										))}
									</select>
								</label>

								<label className={styles["pollSelectBox"]}>
									<span className={styles["pollSelectLabel"]}>
										{t("pollHours")}
									</span>
									<select
										aria-label={t("pollHours")}
										className={styles["pollSelect"]}
										disabled={pollDays === 7}
										onChange={(event) => {
											const nextHours = Number(event.currentTarget.value);
											setPollHours(nextHours);
											if (pollDays === 0 && nextHours === 0 && pollMins < 5) {
												setPollMins(5);
											}
										}}
										value={pollDays === 7 ? 0 : pollHours}
									>
										{HOUR_OPTIONS.map((h) => (
											<option key={h} value={h}>
												{h}
											</option>
										))}
									</select>
								</label>

								<label className={styles["pollSelectBox"]}>
									<span className={styles["pollSelectLabel"]}>
										{t("pollMinutes")}
									</span>
									<select
										aria-label={t("pollMinutes")}
										className={styles["pollSelect"]}
										disabled={pollDays === 7}
										onChange={(event) =>
											setPollMins(Number(event.currentTarget.value))
										}
										value={
											pollDays === 7
												? 0
												: pollDays === 0 && pollHours === 0
													? Math.max(5, pollMins)
													: pollMins
										}
									>
										{MINUTE_OPTIONS.filter(
											(m) => !(pollDays === 0 && pollHours === 0 && m < 5),
										).map((m) => (
											<option key={m} value={m}>
												{m}
											</option>
										))}
									</select>
								</label>
							</div>
						</div>

						<button
							className={styles["pollRemoveFooter"]}
							onClick={() => setPollOpen(false)}
							type="button"
						>
							{t("removePoll")}
						</button>
					</div>
				) : null}

				{quoteOf ? (
					<div className={styles["quotePreview"]}>
						<span className={styles["mentionName"]}>{quoteOf.author.name}</span>
						<span className={styles["mentionHandle"]}>
							@{quoteOf.author.handle}
						</span>
						<div className={styles["quotePreviewText"]}>{quoteOf.text}</div>
					</div>
				) : null}

				{isExpanded ? (
					<div className={styles["toolbar"]}>
						<div className={styles["tools"]}>
							{!submitAction.pending && !unplaced ? (
								<Dictation
									key={replyTo?.id ?? quoteOf?.id ?? "new"}
									onActive={onDictation}
									insert={insertDictation}
								/>
							) : null}
							<input
								accept="image/*,video/*,audio/*"
								className={styles["hiddenInput"]}
								multiple
								onChange={(event) => void handleFiles(event)}
								ref={fileInputRef}
								type="file"
							/>
							<TipIconButton
								className={styles["toolBtn"]}
								disabled={
									media.length >= MAX_MEDIA_PER_POST || uploadAction.pending
								}
								label={t("attachImage")}
								onClick={() => fileInputRef.current?.click()}
							>
								<ImageIcon />
							</TipIconButton>
							<TipIconButton
								aria-pressed={pollOpen}
								className={styles["toolBtn"]}
								label={t("addPoll")}
								onClick={() => setPollOpen((v) => !v)}
							>
								<PollIcon />
							</TipIconButton>
							<TipIconButton
								aria-pressed={scheduledFor !== null}
								className={styles["toolBtn"]}
								label={t("schedule")}
								onClick={() => setScheduleOpen(true)}
							>
								<CalendarMonthIcon />
							</TipIconButton>
							{canShareGlobally ? (
								<button
									className={styles["scopePill"]}
									onClick={() => setShareGlobally((v) => !v)}
									type="button"
								>
									<PublicIcon />
									<span>
										{scopeGlobal ? t("scopeGlobal") : t("scopeProject")}
									</span>
								</button>
							) : null}
						</div>

						<div className={styles["submitGroup"]}>
							{remainingChars <= 400 ? (
								<span
									className={styles["charCount"]}
									data-low={remainingChars <= 50 || undefined}
								>
									{t("charRemaining", remainingChars)}
								</span>
							) : null}
							<button
								className={styles["submitPill"]}
								disabled={!canSubmit}
								onClick={() => void submit()}
								type="button"
							>
								{scheduledFor !== null
									? t("schedule")
									: replyTo
										? coreT("reply")
										: coreT("post")}
							</button>
						</div>
					</div>
				) : null}

				{unplaced && (
					<div>
						<ErrorLine text={t("dictationNotInserted")} />
						<output>{unplaced}</output>
						<TipIconButton
							label={t("dismissDictation")}
							onClick={() => setUnplaced("")}
						>
							<CloseIcon />
						</TipIconButton>
					</div>
				)}
				{submitAction.error ? <ErrorLine text={submitAction.error} /> : null}
				{uploadAction.error ? <ErrorLine text={uploadAction.error} /> : null}
			</div>

			<ScheduleSheet
				onClear={() => setScheduledFor(null)}
				onClose={() => setScheduleOpen(false)}
				onConfirm={(ms) => setScheduledFor(ms)}
				open={scheduleOpen}
				scheduledFor={scheduledFor}
			/>
		</div>
	);
}
