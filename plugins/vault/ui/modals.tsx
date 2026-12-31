import { useDialogViewport } from "./visible-viewport.ts";
// Native <dialog> modals for Quick Switcher (Ctrl/Cmd+K) and New Note.
import {
	AddIcon,
	CloseIcon,
	ErrorLine,
	SearchIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import type { SearchHit } from "../contract.ts";
import { normalizeNotePath } from "../markdown.ts";
import { ContentIcon } from "./content-icon.tsx";
import { messages } from "../messages.ts";
import { colorForSpace } from "./colors.ts";
import { type NewNoteRequest, useVault } from "./context.tsx";
import styles from "./vault.module.css";

const NOTE_TEMPLATES: Readonly<Record<string, (title: string) => string>> = {
	concept: (title) =>
		`---\ntype: concept\ntitle: ${title}\ndescription: \ntags: []\n---\n\n# ${title}\n\n`,
	index: (title) =>
		`---\ntype: index\ntitle: ${title}\ndescription: Map of contents\n---\n\n# ${title}\n\n- \n`,
	person: (title) =>
		`---\ntype: person\ntitle: ${title}\ntags: [people]\n---\n\n# ${title}\n\n`,
	project: (title) =>
		`---\ntype: project\ntitle: ${title}\ntags: [project]\n---\n\n# ${title}\n\n## Goals\n\n- \n`,
	decision: (title) =>
		`---\ntype: decision\ntitle: ${title}\ntags: [decision]\n---\n\n# ${title}\n\n## Context\n\n## Decision\n\n`,
	curious: (title) =>
		`---\ntype: curious\ntitle: ${title}\ntags: [curious]\n---\n\n# ${title}\n\n`,
};

function NativeModal({
	open,
	title,
	onClose,
	onKeyDown,
	children,
}: {
	readonly open: boolean;
	readonly title: string;
	readonly onClose: () => void;
	readonly onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void;
	readonly children: ReactNode;
}) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const pressedOutsideRef = useRef(false);
	useDialogViewport(dialogRef, open);

	useEffect(() => {
		const el = dialogRef.current;
		if (!el) return;
		if (open && !el.open) {
			el.showModal();
		} else if (!open && el.open) {
			el.close();
		}
	}, [open]);

	const isOutside = (
		e: PointerEvent | React.PointerEvent,
		el: HTMLDialogElement,
	) => {
		const r = el.getBoundingClientRect();
		return (
			e.clientX < r.left ||
			e.clientX > r.right ||
			e.clientY < r.top ||
			e.clientY > r.bottom
		);
	};

	if (!open) return null;

	return (
		<dialog
			aria-label={title}
			className={styles["vaultDialog"]}
			onCancel={(e) => {
				e.preventDefault();
				onClose();
			}}
			onClose={onClose}
			onKeyDown={onKeyDown}
			onPointerDown={(e) => {
				if (dialogRef.current) {
					pressedOutsideRef.current = isOutside(e, dialogRef.current);
				}
			}}
			onPointerUp={(e) => {
				if (
					pressedOutsideRef.current &&
					dialogRef.current &&
					isOutside(e, dialogRef.current)
				) {
					onClose();
				}
				pressedOutsideRef.current = false;
			}}
			ref={dialogRef}
			{...({ closedby: "any" } as Record<string, string>)}
		>
			{children}
		</dialog>
	);
}

export function isSwitcherShortcut(
	e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
) {
	return (
		(e.metaKey || e.ctrlKey) &&
		!e.altKey &&
		!e.shiftKey &&
		["k", "o"].includes(e.key.toLowerCase())
	);
}

export function QuickSwitcherModal({
	open,
	onClose,
}: {
	readonly open: boolean;
	readonly onClose: () => void;
}) {
	if (!open) return null;
	return <QuickSwitcherInner onClose={onClose} />;
}

function QuickSwitcherInner({ onClose }: { readonly onClose: () => void }) {
	const { api, revision, spaceColors, openNote, openOrCreateLink } = useVault();
	const { overlap } = useAction(api);
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<{
		query: string;
		revision: string;
		hits: SearchHit[];
	}>();
	const ready = results?.query === query && results.revision === revision;
	const hits = ready ? results.hits : [];
	const [selectedIdx, setSelectedIdx] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	useEffect(() => {
		let cancelled = false;
		const timer = setTimeout(
			() => {
				void overlap(async (ctx) => {
					try {
						const res = await api.plain.search({ query, limit: 20 }, ctx);
						if (!cancelled) {
							setResults({ query, revision, hits: res.hits });
							setSelectedIdx(0);
						}
					} catch {
						if (!cancelled) setResults(undefined);
					}
				});
			},
			query ? 90 : 0,
		);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [api, overlap, query, revision]);

	const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			setSelectedIdx((i) => Math.min(Math.max(0, hits.length - 1), i + 1));
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			setSelectedIdx((i) => Math.max(0, i - 1));
		} else if (e.key === "Enter") {
			e.preventDefault();
			if (!ready) return;
			const pick = hits[selectedIdx];
			if (pick) {
				openNote(pick.note.id);
				onClose();
			} else if (query.trim()) {
				void openOrCreateLink(query.trim());
				onClose();
			}
		}
	};

	return (
		<NativeModal
			onClose={onClose}
			open
			title="Quick switcher"
			onKeyDown={(e) => {
				if (
					e.nativeEvent.isComposing ||
					(e.key !== "Escape" && !isSwitcherShortcut(e))
				)
					return;
				e.preventDefault();
				e.stopPropagation();
				// Native close restores the opener before React removes the dialog.
				if (e.key === "Escape") e.currentTarget.close();
			}}
		>
			<div className={styles["switcherBox"]}>
				<div className={styles["switcherInputRow"]}>
					<SearchIcon />
					<input
						aria-label="Search Vault or create a note"
						className={styles["switcherInput"]}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={handleKeyDown}
						placeholder="Search or create…"
						ref={inputRef}
						type="search"
						value={query}
					/>
					<button
						aria-label="Close"
						className={styles["iconBtn"]}
						onClick={onClose}
						type="button"
					>
						<CloseIcon />
					</button>
				</div>
				<div className={styles["switcherResults"]}>
					{hits.map((hit, idx) => (
						<button
							className={styles["switcherRow"]}
							data-active={idx === selectedIdx ? "true" : undefined}
							key={hit.note.id}
							onClick={() => {
								openNote(hit.note.id);
								onClose();
							}}
							onMouseEnter={() => setSelectedIdx(idx)}
							type="button"
						>
							<div className={styles["switcherRowTop"]}>
								{hit.note.id.startsWith("thing:") && (
									<ContentIcon kind={hit.note.noteType} />
								)}
								<span className={styles["switcherTitle"]}>
									{hit.note.title}
								</span>
								<span className={styles["switcherMeta"]}>
									<span
										className={styles["spaceDot"]}
										style={{
											background: colorForSpace(hit.note.space, spaceColors),
										}}
									/>
									{hit.note.spaceName} ·{" "}
									{hit.note.id.startsWith("thing:")
										? hit.note.noteType
										: hit.note.path}
								</span>
							</div>
							{hit.excerpt ? (
								<div className={styles["switcherExcerpt"]}>{hit.excerpt}</div>
							) : null}
						</button>
					))}
					{query.trim() ? (
						<button
							className={styles["switcherCreateRow"]}
							onClick={() => {
								void openOrCreateLink(query.trim());
								onClose();
							}}
							type="button"
						>
							<AddIcon />
							<span>Create note &ldquo;{query.trim()}&rdquo;</span>
						</button>
					) : null}
				</div>
			</div>
		</NativeModal>
	);
}

export function NewNoteModal({
	request,
	onClose,
}: {
	readonly request: NewNoteRequest | null;
	readonly onClose: () => void;
}) {
	if (!request) return null;
	return <NewNoteInner onClose={onClose} request={request} />;
}

function NewNoteInner({
	request,
	onClose,
}: {
	readonly request: NewNoteRequest;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { api, overview, defaultWriteSpace, openNote } = useVault();
	const { overlap } = useAction(api);
	const [title, setTitle] = useState(request.initialTitle ?? "");
	const [path, setPath] = useState(request.initialPath ?? "");
	const [pathTouched, setPathTouched] = useState(Boolean(request.initialPath));
	const [space, setSpace] = useState(request.initialSpace ?? defaultWriteSpace);
	const [template, setTemplate] = useState("concept");
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const titleRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		titleRef.current?.focus();
	}, []);

	const computedPath = pathTouched
		? path
		: title.trim()
			? normalizeNotePath(
					title
						.trim()
						.toLowerCase()
						.replace(/[^a-z0-9/_-]+/g, "-")
						.replace(/^-+|-+$/g, "") || "untitled",
				)
			: "";

	const submit = async () => {
		const finalTitle = title.trim() || "Untitled";
		const finalPath = normalizeNotePath(computedPath || finalTitle);
		const build = NOTE_TEMPLATES[template] ?? NOTE_TEMPLATES["concept"]!;
		setSaving(true);
		await overlap(async (ctx) => {
			try {
				const created = await api.plain.saveNote(
					{
						space,
						path: finalPath,
						content: build(finalTitle),
						createOnly: true,
					},
					ctx,
				);
				openNote(created.id);
				onClose();
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not create note");
			} finally {
				setSaving(false);
			}
		});
	};

	return (
		<NativeModal onClose={onClose} open title={t("newNote")}>
			<form
				className={styles["modalForm"]}
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<div className={styles["modalHeader"]}>
					<h1>{t("newNote")}</h1>
					<button
						aria-label={t("close")}
						className={styles["iconBtn"]}
						onClick={onClose}
						type="button"
					>
						<CloseIcon />
					</button>
				</div>

				<label className={styles["fieldLabel"]}>
					<span>Title</span>
					<input
						className={styles["modalInput"]}
						onChange={(e) => setTitle(e.target.value)}
						placeholder="e.g. Roam Architecture"
						ref={titleRef}
						required
						value={title}
					/>
				</label>

				<label className={styles["fieldLabel"]}>
					<span>Path</span>
					<input
						className={styles["modalInput"]}
						onChange={(e) => {
							setPath(e.target.value);
							setPathTouched(true);
						}}
						placeholder="concepts/roam-architecture.md"
						value={computedPath}
					/>
				</label>

				<div className={styles["modalRow2"]}>
					<label className={styles["fieldLabel"]}>
						<span>Space</span>
						<select
							className={styles["modalSelect"]}
							onChange={(e) => setSpace(e.target.value)}
							value={space}
						>
							{(overview?.spaces ?? [{ id: "", name: "Global" }]).map((sp) => (
								<option key={sp.id || "__global"} value={sp.id}>
									{sp.name}
								</option>
							))}
						</select>
					</label>

					<label className={styles["fieldLabel"]}>
						<span>Type</span>
						<select
							className={styles["modalSelect"]}
							onChange={(e) => setTemplate(e.target.value)}
							value={template}
						>
							{Object.keys(NOTE_TEMPLATES).map((k) => (
								<option key={k} value={k}>
									{k}
								</option>
							))}
						</select>
					</label>
				</div>

				{error ? <ErrorLine text={error} /> : null}

				<div className={styles["modalActions"]}>
					<button
						className={styles["secondaryBtnSmall"]}
						onClick={onClose}
						type="button"
					>
						{t("cancel")}
					</button>
					<button
						className={styles["primaryBtnSmall"]}
						disabled={saving}
						type="submit"
					>
						{t("create")}
					</button>
				</div>
			</form>
		</NativeModal>
	);
}
