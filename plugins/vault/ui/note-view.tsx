// Roam-native note view: native collaborative DocumentView (Comment, Edit, Done) + non-destructive wikilink overlay + Knowledge Inspector.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentView } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	DockToRightIcon,
	ErrorLine,
	HostedView,
	KeepIcon,
	KeepOffIcon,
	LanIcon,
	LinkIcon,
	OpenInNewIcon,
	RefreshIcon,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	DiagnosticItem,
	NoteDetail,
	OutgoingLink,
	UnlinkedMention,
} from "../contract.ts";
import { blockAnchorOffset, extractHeadings } from "../markdown.ts";
import { messages } from "../messages.ts";
import { colorForSpace, colorForType } from "./colors.ts";
import { useVault } from "./context.tsx";
import { GraphCanvas } from "./graph-view.tsx";
import { slugifyAnchor } from "./markdown-view.tsx";
import styles from "./vault.module.css";
import {
	hitTestWikilink,
	nativeBlockAt,
	useDocumentWikilinkOverlay,
} from "./wikilink-overlay.ts";

const NOOP_PIECE = () => {};
const EMPTY_OUTGOING: readonly OutgoingLink[] = [];

export function NoteView({ noteId }: { readonly noteId: string }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const {
		api,
		revision,
		spaceColors,
		go,
		openNote,
		pendingAnchor,
		consumePendingAnchor,
		openOrCreateLink,
		refreshOverview,
		setTagFilter,
	} = useVault();
	const { overlap } = useAction(api);

	const [note, setNote] = useState<NoteDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [inspectorOpen, setInspectorOpen] = useState(true);
	const [localDepth, setLocalDepth] = useState<1 | 2>(1);
	const [propsOpen, setPropsOpen] = useState(true);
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
				setError(err instanceof Error ? err.message : "Note not found");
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
		},
		[note?.content],
	);

	// Fetch Blood Oxide diagnostics and unlinked mentions for the active note.
	useEffect(() => {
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
	}, [api, noteId, overlap, revision]);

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
		markdown: note?.content ?? "",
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

	const headings = useMemo(
		() => extractHeadings(note?.content ?? ""),
		[note?.content],
	);

	const propEntries = useMemo(
		() => Object.entries(note?.properties ?? {}),
		[note?.properties],
	);

	const docTarget = useMemo(
		() =>
			note?.workspaceId && note?.thingId
				? {
						kind: "thing" as const,
						workspace: note.workspaceId as WorkspaceId,
						thing: note.thingId as ThingId,
					}
				: null,
		[note],
	);

	const openNative = () => {
		if (docTarget) {
			links.open(docTarget);
			return;
		}
		if (note?.workspaceId) {
			links.open({
				kind: "workspace",
				workspace: note.workspaceId as WorkspaceId,
			});
		}
	};

	if (loading && !note) {
		return <div className={styles["centerEmpty"]}>Loading note…</div>;
	}

	if (!note) {
		return (
			<div className={styles["centerEmpty"]}>
				<ErrorLine text={error ?? "Note not found"} />
			</div>
		);
	}

	return (
		<div className={styles["noteWorkspace"]}>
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
						<button
							aria-label={t("refresh")}
							className={styles["iconBtn"]}
							onClick={refreshOverview}
							title={t("refresh")}
							type="button"
						>
							<RefreshIcon />
						</button>

						<button
							aria-label={t("openInRoam")}
							className={styles["iconBtn"]}
							onClick={openNative}
							title={t("openInRoam")}
							type="button"
						>
							<OpenInNewIcon />
						</button>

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

						<button
							aria-label="Toggle inspector"
							aria-pressed={inspectorOpen}
							className={styles["iconBtn"]}
							data-active={inspectorOpen ? "true" : undefined}
							onClick={() => setInspectorOpen((v) => !v)}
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
				</div>
			</div>

			{inspectorOpen ? (
				<aside className={styles["inspector"]}>
					<section className={styles["inspectorSection"]}>
						<div className={styles["inspectorHeader"]}>
							<span className={styles["sectionLabel"]}>
								<LanIcon />
								<span>{t("localGraph")}</span>
							</span>
							<div className={styles["segmentedSmall"]}>
								{([1, 2] as const).map((d) => (
									<button
										className={styles["miniPill"]}
										data-active={localDepth === d ? "true" : undefined}
										key={d}
										onClick={() => setLocalDepth(d)}
										type="button"
									>
										{d}h
									</button>
								))}
							</div>
						</div>
						<div className={styles["localGraphBox"]}>
							<GraphCanvas
								centerNoteId={note.id}
								compact
								depth={localDepth}
								onCreateGhost={(label) => void openOrCreateLink(label, note)}
								onOpenNote={openNote}
							/>
						</div>
					</section>

					{propEntries.length > 0 ? (
						<section className={styles["propertiesBox"]}>
							<button
								aria-expanded={propsOpen}
								className={styles["propertiesToggle"]}
								onClick={() => setPropsOpen((v) => !v)}
								type="button"
							>
								<span>{t("properties")}</span>
								<span className={styles["pillCount"]}>
									{propEntries.length}
								</span>
							</button>
							{propsOpen ? (
								<dl className={styles["propertiesGrid"]}>
									{propEntries.map(([k, v]) => (
										<div className={styles["propRow"]} key={k}>
											<dt className={styles["propKey"]}>{k}</dt>
											<dd className={styles["propVal"]}>{v}</dd>
										</div>
									))}
								</dl>
							) : null}
						</section>
					) : null}

					{diagnostics.length > 0 ? (
						<section className={styles["inspectorSection"]}>
							<div className={styles["inspectorHeader"]}>
								<span className={styles["sectionLabel"]}>Diagnostics</span>
								<span className={styles["pillCount"]}>
									{diagnostics.length}
								</span>
							</div>
							<div className={styles["linkList"]}>
								{diagnostics.map((d, idx) => (
									<button
										className={styles["diagRow"]}
										key={`${d.kind}-${d.targetRaw}-${d.line}-${idx}`}
										onClick={() => {
											if (d.kind === "unresolved_note") {
												void openOrCreateLink(d.targetRaw, note);
											} else if (d.targetNoteId) {
												openNote(d.targetNoteId);
											}
										}}
										title={d.message}
										type="button"
									>
										<span className={styles["diagLine"]}>L{d.line}</span>
										<span className={styles["diagMsg"]}>{d.message}</span>
									</button>
								))}
							</div>
						</section>
					) : null}

					<section className={styles["inspectorSection"]}>
						<div className={styles["inspectorHeader"]}>
							<span className={styles["sectionLabel"]}>
								<LinkIcon />
								<span>{t("backlinks")}</span>
							</span>
							<span className={styles["pillCount"]}>
								{note.backlinks.length}
							</span>
						</div>
						{note.backlinks.length === 0 ? (
							<div className={styles["mutedLine"]}>{t("emptyBacklinks")}</div>
						) : (
							<div className={styles["linkList"]}>
								{note.backlinks.map((bl, idx) => (
									<button
										className={styles["backlinkCard"]}
										key={`${bl.sourceId}-${idx}`}
										onClick={() => openNote(bl.sourceId)}
										type="button"
									>
										<div className={styles["backlinkTop"]}>
											<span
												className={styles["noteDot"]}
												style={{ background: colorForType(bl.sourceType) }}
											/>
											<span className={styles["backlinkTitle"]}>
												{bl.sourceTitle}
											</span>
											{bl.sourceSpace !== note.space ? (
												<span className={styles["treeSpaceBadge"]}>
													{bl.sourceSpaceName}
												</span>
											) : null}
										</div>
										{bl.context ? (
											<p className={styles["backlinkContext"]}>{bl.context}</p>
										) : null}
									</button>
								))}
							</div>
						)}
					</section>

					{unlinkedMentions.length > 0 ? (
						<section className={styles["inspectorSection"]}>
							<div className={styles["inspectorHeader"]}>
								<span className={styles["sectionLabel"]}>
									Unlinked mentions
								</span>
								<span className={styles["pillCount"]}>
									{unlinkedMentions.length}
								</span>
							</div>
							<div className={styles["linkList"]}>
								{unlinkedMentions.map((m, idx) => (
									<div
										className={styles["unlinkedCard"]}
										key={`${m.sourceId}-${m.line}-${idx}`}
									>
										<div className={styles["backlinkTop"]}>
											<button
												className={styles["unlinkedTitleBtn"]}
												onClick={() => openNote(m.sourceId)}
												type="button"
											>
												{m.sourceTitle}
											</button>
											<button
												className={styles["linkActionBtn"]}
												onClick={() => handleLinkMention(m)}
												type="button"
											>
												Link
											</button>
										</div>
										<p className={styles["backlinkContext"]}>{m.context}</p>
									</div>
								))}
							</div>
						</section>
					) : null}

					<section className={styles["inspectorSection"]}>
						<div className={styles["inspectorHeader"]}>
							<span className={styles["sectionLabel"]}>
								{t("outgoingLinks")}
							</span>
							<span className={styles["pillCount"]}>
								{note.outgoing.length}
							</span>
						</div>
						{note.outgoing.length === 0 ? (
							<div className={styles["mutedLine"]}>{t("emptyOutgoing")}</div>
						) : (
							<div className={styles["linkList"]}>
								{note.outgoing.map((out, idx) => (
									<button
										className={styles["outgoingRow"]}
										data-unresolved={!out.resolved ? "true" : undefined}
										key={`${out.targetRaw}-${idx}`}
										onClick={() => {
											if (out.targetId) {
												const hash = out.targetRaw.indexOf("#");
												const sub =
													hash >= 0 ? out.targetRaw.slice(hash + 1) : undefined;
												openNote(out.targetId, sub);
											} else {
												void openOrCreateLink(out.targetRaw, note);
											}
										}}
										type="button"
									>
										<span className={styles["outgoingDot"]} />
										<span className={styles["treeLabel"]}>
											{out.targetTitle}
										</span>
										{!out.resolved ? (
											<span className={styles["createHint"]}>+</span>
										) : null}
									</button>
								))}
							</div>
						)}
					</section>

					<section className={styles["inspectorSection"]}>
						<div className={styles["inspectorHeader"]}>
							<span className={styles["sectionLabel"]}>{t("outline")}</span>
							<span className={styles["pillCount"]}>{headings.length}</span>
						</div>
						{headings.length === 0 ? (
							<div className={styles["mutedLine"]}>{t("emptyOutline")}</div>
						) : (
							<div className={styles["outlineList"]}>
								{headings.map((h) => (
									<button
										className={styles["outlineLink"]}
										key={`${h.slug}-${h.line}`}
										onClick={() => {
											requestAnimationFrame(() => scrollToAnchor(h.slug));
										}}
										style={{ paddingInlineStart: `${(h.level - 1) * 10}px` }}
										type="button"
									>
										{h.text}
									</button>
								))}
							</div>
						)}
					</section>
				</aside>
			) : null}
		</div>
	);
}
