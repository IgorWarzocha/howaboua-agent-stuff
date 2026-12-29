import {
	ChevronRightIcon,
	VisibilityIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo, useState } from "react";
import type {
	DiagnosticItem,
	NoteDetail,
	UnlinkedMention,
} from "../contract.ts";
import { extractHeadings } from "../markdown.ts";
import { messages } from "../messages.ts";
import { useVault } from "./context.tsx";
import { GraphCanvas } from "./graph-view.tsx";
import styles from "./vault.module.css";

function Disclosure({
	label,
	count,
	children,
}: {
	readonly label: string;
	readonly count?: number;
	readonly children: ReactNode;
}) {
	const [expanded, setExpanded] = useState(false);
	return (
		<section className={styles["inspectorSection"]}>
			<button
				className={styles["inspectorToggle"]}
				type="button"
				aria-expanded={expanded}
				onClick={() => setExpanded(!expanded)}
			>
				<ChevronRightIcon />
				<span>{label}</span>
				{count !== undefined ? (
					<span className={styles["pillCount"]}>{count}</span>
				) : null}
			</button>
			{expanded ? children : null}
		</section>
	);
}

export function NoteInspector({
	note,
	diagnostics,
	unlinkedMentions,
	handleLinkMention,
	scrollToAnchor,
}: {
	readonly note: NoteDetail;
	readonly diagnostics: readonly DiagnosticItem[];
	readonly unlinkedMentions: readonly UnlinkedMention[];
	readonly handleLinkMention: (mention: UnlinkedMention) => void;
	readonly scrollToAnchor: (anchor: string) => void;
}) {
	const { t } = useMessages(messages);
	const { openNote, openOrCreateLink } = useVault();
	const [localDepth, setLocalDepth] = useState<1 | 2>(1);
	const [previews, setPreviews] = useState(false);
	const headings = useMemo(() => extractHeadings(note.content), [note.content]);
	const propEntries = Object.entries(note.properties);
	return (
		<aside className={styles["inspector"]}>
			<section className={styles["inspectorSection"]}>
				<div className={styles["inspectorHeader"]}>
					<span className={styles["sectionLabel"]}>
						{t("backlinks")}{" "}
						<span className={styles["pillCount"]}>{note.backlinks.length}</span>
					</span>
					{note.backlinks.length > 0 ? (
						<button
							type="button"
							className={styles["iconBtn"]}
							title="Backlink previews"
							aria-label="Backlink previews"
							aria-pressed={previews}
							data-active={previews || undefined}
							onClick={() => setPreviews(!previews)}
						>
							<VisibilityIcon />
						</button>
					) : null}
				</div>
				{note.backlinks.length === 0 ? (
					<div className={styles["mutedLine"]}>{t("emptyBacklinks")}</div>
				) : (
					<div className={styles["linkList"]}>
						{note.backlinks.map((bl, idx) => (
							<button
								type="button"
								key={bl.sourceId + "-" + idx}
								className={styles["backlinkRow"]}
								onClick={() => openNote(bl.sourceId)}
								title={bl.sourceSpaceName + " · " + bl.sourcePath}
							>
								<span>{bl.sourceTitle}</span>
								{previews ? (
									<span className={styles["linkPreview"]}>
										{bl.sourceSpaceName} · {bl.sourcePath}
										{bl.context ? (
											<>
												<br />
												{bl.context}
											</>
										) : null}
									</span>
								) : null}
							</button>
						))}
					</div>
				)}
			</section>
			<section className={styles["inspectorSection"]}>
				<div className={styles["inspectorHeader"]}>
					<span className={styles["sectionLabel"]}>
						{t("outgoingLinks")}{" "}
						<span className={styles["pillCount"]}>{note.outgoing.length}</span>
					</span>
				</div>
				{note.outgoing.length === 0 ? (
					<div className={styles["mutedLine"]}>{t("emptyOutgoing")}</div>
				) : (
					<div className={styles["linkList"]}>
						{note.outgoing.map((out, idx) => (
							<button
								className={styles["outgoingRow"]}
								title={out.targetPath || out.targetRaw}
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
								<span className={styles["treeLabel"]}>{out.targetTitle}</span>
								{!out.resolved ? (
									<span className={styles["createHint"]}>+</span>
								) : null}
							</button>
						))}
					</div>
				)}
			</section>
			{diagnostics.length > 0 ? (
				<section className={styles["inspectorSection"]}>
					<div className={styles["inspectorHeader"]}>
						<span className={styles["sectionLabel"]}>Diagnostics</span>
						<span className={styles["pillCount"]}>{diagnostics.length}</span>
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
			{unlinkedMentions.length > 0 ? (
				<section className={styles["inspectorSection"]}>
					<div className={styles["inspectorHeader"]}>
						<span className={styles["sectionLabel"]}>Unlinked mentions</span>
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
			<Disclosure label={t("localGraph")}>
				<div className={styles["segmentedSmall"]}>
					{([1, 2] as const).map((d) => (
						<button
							className={styles["miniPill"]}
							aria-pressed={localDepth === d}
							data-active={localDepth === d ? "true" : undefined}
							key={d}
							onClick={() => setLocalDepth(d)}
							type="button"
						>
							{d === 1 ? "1 hop" : "2 hops"}
						</button>
					))}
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
			</Disclosure>
			{propEntries.length > 0 ? (
				<Disclosure label={t("properties")} count={propEntries.length}>
					<dl className={styles["propertiesGrid"]}>
						{propEntries.map(([k, v]) => (
							<div className={styles["propRow"]} key={k}>
								<dt className={styles["propKey"]}>{k}</dt>
								<dd className={styles["propVal"]}>{v}</dd>
							</div>
						))}
					</dl>
				</Disclosure>
			) : null}
			<Disclosure label={t("outline")} count={headings.length}>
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
			</Disclosure>
		</aside>
	);
}
