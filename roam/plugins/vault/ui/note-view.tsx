// Roam-native note view: native collaborative DocumentView (Comment, Edit, Done) + non-destructive wikilink overlay + Knowledge Inspector.
import {
	isChordError,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentView } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	DockToRightIcon,
	ErrorLine,
	HostedView,
	KeepIcon,
	KeepOffIcon,
	useAction,
	useSheet,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	DiagnosticItem,
	NoteDetail,
	OutgoingLink,
	UnlinkedMention,
} from "../contract.ts";
import { blockAnchorOffset } from "../markdown.ts";
import { messages } from "../messages.ts";
import { colorForSpace, colorForType } from "./colors.ts";
import { useVault } from "./context.tsx";
import { usePropertyEditor } from "./note-properties.tsx";
import { NoteInspector } from "./note-inspector.tsx";
import { slugifyAnchor } from "./markdown-view.tsx";
import { useReaderFrontmatter } from "./reader-frontmatter.ts";
import { ContentView } from "./content-view.tsx";
import styles from "./vault.module.css";
import {
	hitTestWikilink,
	nativeBlockAt,
	useDocumentWikilinkOverlay,
} from "./wikilink-overlay.ts";

const NOOP_PIECE = () => {};
const EMPTY_OUTGOING: readonly OutgoingLink[] = [];

export function NoteView({
	noteId,
	narrow,
}: {
	readonly noteId: string;
	readonly narrow: boolean;
}) {
	const { t } = useMessages(messages);
	const {
		api,
		revision,
		spaceColors,
		go,
		openNote,
		openedContentId,
		pendingAnchor,
		consumePendingAnchor,
		openOrCreateLink,
		refreshOverview,
		setTagFilter,
	} = useVault();
	const isContent = noteId.startsWith("thing:");
	const { overlap } = useAction(api);

	const [note, setNote] = useState<NoteDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [wideOpen, setWideOpen] = useState(true);
	const drawer = useSheet();
	const drawerOpen = drawer.isOpen("inspector");
	useEffect(() => {
		if (!narrow && drawerOpen) drawer.close();
	}, [drawer, drawerOpen, narrow]);
	const inspectorOpen = narrow ? drawerOpen : wideOpen;

	const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
	const [unlinkedMentions, setUnlinkedMentions] = useState<UnlinkedMention[]>(
		[],
	);

	const docStageRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		let cancelled = false;
		void overlap(async (ctx) => {
			try {
				const loaded = await api.plain.getNote({ id: noteId }, ctx);
				if (cancelled) return;
				setNote(loaded);
				setError(null);
				setLoading(false);
			} catch (err) {
				if (cancelled) return;
				// A deleted or no longer readable note must not leave its links behind.
				// Keep the native editor mounted on transient connection errors.
				if (
					isChordError(err, "invalid") ||
					isChordError(err, "forbidden") ||
					isChordError(err, "gone")
				)
					setNote(null);
				setError(err instanceof Error ? err.message : "Item not found");
				setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [api, noteId, overlap, revision]);

	const scrollToAnchor = useCallback(
		(anchor: string) => {
			const container = docStageRef.current;
			if (!container) return;
			const trimmed = anchor.trim();
			if (!trimmed) return;
			if (trimmed.startsWith("^")) {
				const offset = blockAnchorOffset(note?.content ?? "", trimmed);
				if (offset !== undefined) {
					const block = nativeBlockAt(container, offset);
					if (!block) return false;
					block.scrollIntoView({ behavior: "smooth", block: "center" });
				}
				return;
			}
			const slug = slugifyAnchor(trimmed);
			const byId = container.querySelector<HTMLElement>(
				`[id="${CSS.escape(slug)}"]`,
			);
			if (byId) {
				byId.scrollIntoView({ behavior: "smooth", block: "start" });
				return;
			}
			const want = trimmed.toLowerCase();
			for (const h of container.querySelectorAll<HTMLElement>(
				"h1, h2, h3, h4, h5, h6",
			)) {
				const text = (h.textContent ?? "").trim();
				if (slugifyAnchor(text) === slug || text.toLowerCase() === want) {
					h.scrollIntoView({ behavior: "smooth", block: "start" });
					return;
				}
			}
			// HostedView can mount the heading after the note detail arrives.
			return false;
		},
		[note?.content],
	);

	// Fetch Blood Oxide diagnostics and unlinked mentions for Markdown.
	useEffect(() => {
		if (isContent) return;
		let cancelled = false;
		void overlap(async (ctx) => {
			try {
				const [diagRes, mentionRes] = await Promise.all([
					api.plain.diagnose({ noteId }, ctx),
					api.plain.unlinkedMentions({ noteId }, ctx),
				]);
				if (cancelled) return;
				setDiagnostics(diagRes.diagnostics);
				setUnlinkedMentions(mentionRes.mentions);
			} catch {
				if (cancelled) return;
				setDiagnostics([]);
				setUnlinkedMentions([]);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [api, noteId, overlap, revision, isContent]);

	const handleTogglePin = () => {
		if (!note) return;
		void overlap(async (ctx) => {
			const updated = await api.plain.togglePin(
				{ id: note.id, pinned: !note.pinned },
				ctx,
			);
			setNote((prev) => (prev ? { ...prev, pinned: updated.pinned } : prev));
		});
	};

	const handleLinkMention = (mention: UnlinkedMention) => {
		if (!note) return;
		void overlap(async (ctx) => {
			const ok = await api.plain.linkMention(
				{
					sourceNoteId: mention.sourceId,
					targetNoteId: note.id,
					line: mention.line,
					matchedText: mention.matchedText,
				},
				ctx,
			);
			if (ok) {
				setUnlinkedMentions((prev) =>
					prev.filter(
						(m) =>
							!(m.sourceId === mention.sourceId && m.line === mention.line),
					),
				);
				refreshOverview();
			}
		});
	};

	const spansRef = useDocumentWikilinkOverlay({
		containerRef: docStageRef,
		markdown: isContent ? "" : (note?.content ?? ""),
		outgoing: note?.outgoing ?? EMPTY_OUTGOING,
		noteId,
		onExitEdit: refreshOverview,
	});

	const hasNote = Boolean(note);
	useEffect(() => {
		const stage = docStageRef.current;
		if (!stage || !hasNote) return;

		const isInteractive = (target: EventTarget | null) =>
			target instanceof Element &&
			Boolean(
				target.closest(
					"a, button, input, textarea, [data-markdown-documents-editing]",
				),
			);

		const onPointerMove = (e: PointerEvent) => {
			if (isInteractive(e.target)) {
				stage.style.cursor = "";
				return;
			}
			const hit = hitTestWikilink(spansRef.current, e.clientX, e.clientY);
			stage.style.cursor = hit ? "pointer" : "";
		};

		const onClick = (e: MouseEvent) => {
			if (e.defaultPrevented || isInteractive(e.target)) return;
			const sel = window.getSelection();
			if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
			const hit = hitTestWikilink(spansRef.current, e.clientX, e.clientY);
			if (!hit) return;
			e.preventDefault();
			if (!hit.targetRaw && hit.subpath) {
				scrollToAnchor(hit.subpath);
				return;
			}
			if (hit.targetId) {
				if (hit.targetId === noteId && hit.subpath) {
					scrollToAnchor(hit.subpath);
				} else {
					openNote(hit.targetId, hit.subpath);
				}
				return;
			}
			if (note) {
				void openOrCreateLink(hit.targetRaw, note, hit.subpath);
			}
		};

		stage.addEventListener("pointermove", onPointerMove);
		stage.addEventListener("click", onClick);
		return () => {
			stage.removeEventListener("pointermove", onPointerMove);
			stage.removeEventListener("click", onClick);
			stage.style.cursor = "";
		};
	}, [
		hasNote,
		note,
		noteId,
		openNote,
		openOrCreateLink,
		scrollToAnchor,
		spansRef,
	]);

	useEffect(() => {
		const stage = docStageRef.current;
		if (!pendingAnchor || !note || !stage) return;
		// HostedView mounts independently of the note detail request.
		let observer: MutationObserver | undefined;
		const visit = () => {
			if (scrollToAnchor(pendingAnchor) === false) {
				observer ??= new MutationObserver(visit);
				observer.observe(stage, { childList: true, subtree: true });
				return;
			}
			observer?.disconnect();
			consumePendingAnchor();
		};
		const frame = requestAnimationFrame(visit);
		return () => {
			observer?.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [consumePendingAnchor, note, pendingAnchor, scrollToAnchor]);

	useReaderFrontmatter(
		docStageRef,
		note && Object.keys(note.properties).length ? note.content : undefined,
	);

	const workspaceId = note?.workspaceId;
	const thingId = note?.thingId;
	const docTarget = useMemo(
		() =>
			!isContent && workspaceId && thingId
				? {
						kind: "thing" as const,
						workspace: workspaceId as WorkspaceId,
						thing: thingId as ThingId,
					}
				: null,
		[thingId, workspaceId, isContent],
	);

	const propertyEditor = usePropertyEditor(
		docTarget,
		isContent ? undefined : note?.content,
	);
	if (loading && !note) {
		return <div className={styles["centerEmpty"]}>Loading…</div>;
	}

	if (!note) {
		return (
			<div className={styles["centerEmpty"]}>
				<ErrorLine text={error ?? "Item not found"} />
			</div>
		);
	}

	return (
		<div
			className={styles["noteWorkspace"]}
			data-inspecting={(narrow && inspectorOpen) || undefined}
		>
			<div className={styles["noteMain"]}>
				<header className={styles["noteToolbar"]}>
					<div className={styles["breadcrumb"]}>
						<span
							className={styles["spaceTag"]}
							style={{
								borderColor: colorForSpace(note.space, spaceColors),
							}}
						>
							<span
								className={styles["spaceDot"]}
								style={{ background: colorForSpace(note.space, spaceColors) }}
							/>
							{note.spaceName}
						</span>
						<span className={styles["crumbSep"]}>/</span>
						<span className={styles["treeLabel"]}>{note.path}</span>
					</div>

					<div className={styles["toolbarRight"]}>
						{isContent ? (
							<span className={styles["typePill"]}>{note.noteType}</span>
						) : (
							<button
								aria-label={note.pinned ? t("unpin") : t("pin")}
								className={styles["iconBtn"]}
								data-active={note.pinned ? "true" : undefined}
								onClick={handleTogglePin}
								title={note.pinned ? t("unpin") : t("pin")}
								type="button"
							>
								{note.pinned ? <KeepIcon /> : <KeepOffIcon />}
							</button>
						)}

						<button
							aria-label="Toggle inspector"
							aria-pressed={inspectorOpen}
							className={styles["iconBtn"]}
							data-active={inspectorOpen ? "true" : undefined}
							onClick={() =>
								narrow
									? drawerOpen
										? drawer.close()
										: drawer.open("inspector")
									: setWideOpen(!wideOpen)
							}
							title="Toggle inspector"
							type="button"
						>
							<DockToRightIcon />
						</button>
					</div>
				</header>

				{error ? (
					<div className={styles["inlineError"]}>
						<ErrorLine text={error} />
					</div>
				) : null}

				<div className={styles["noteBodyStage"]}>
					{isContent ? (
						<ContentView note={note} deliberate={openedContentId === note.id} />
					) : (
						<div className={styles["documentStage"]} ref={docStageRef}>
							<div className={styles["documentFrame"]}>
								{note.noteType || note.tags.length > 0 ? (
									<div className={styles["propsSummary"]}>
										{note.noteType ? (
											<span
												className={styles["typePill"]}
												style={{ color: colorForType(note.noteType) }}
											>
												{note.noteType}
											</span>
										) : null}
										{note.tags.map((tg) => (
											<button
												className={styles["miniTag"]}
												key={tg}
												onClick={() => {
													setTagFilter(tg);
													go({ kind: "graph" });
												}}
												type="button"
											>
												#{tg}
											</button>
										))}
									</div>
								) : null}

								{docTarget ? (
									<HostedView
										onPiece={NOOP_PIECE}
										piece={[]}
										target={docTarget}
										view={DocumentView}
									/>
								) : null}
							</div>
						</div>
					)}
				</div>
			</div>

			{inspectorOpen ? (
				<NoteInspector
					propertyEditor={isContent ? null : propertyEditor}
					note={note}
					diagnostics={diagnostics}
					unlinkedMentions={unlinkedMentions}
					handleLinkMention={handleLinkMention}
					scrollToAnchor={(anchor) => {
						drawer.close();
						scrollToAnchor(anchor);
					}}
				/>
			) : null}
		</div>
	);
}
