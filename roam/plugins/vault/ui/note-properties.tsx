import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	CheckIcon,
	CloseIcon,
	type Target,
	useAction,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { NoteDetail } from "../contract.ts";
import { parseFrontmatter } from "../markdown.ts";
import styles from "./vault.module.css";

// Use the source, never the flattened index. Keep both fences and their
// whitespace outside the textarea, which normalizes line endings to LF.
function headerOf(content: string) {
	if (!content.startsWith("---") || !parseFrontmatter(content).hasFrontmatter)
		return null;
	const match = /^(---\r?\n)([\s\S]*?)(^[ \t]*---[ \t]*(?:\r?\n|$))/m.exec(
		content,
	);
	if (!match) return null;
	const [raw, open, yaml, close] = match;
	if (!open || !yaml || !close) return null;
	const endings = yaml.match(/\r?\n/g) ?? [];
	const value = yaml.replaceAll("\r\n", "\n").slice(0, -1);
	return {
		raw,
		value,
		replace(text: string) {
			const lines = text.split("\n");
			return (
				open +
				lines.map((line, i) => line + (endings[i] ?? open.slice(3))).join("") +
				close
			);
		},
	};
}

type Draft = { base: NonNullable<ReturnType<typeof headerOf>>; value: string };
const conflict =
	"Properties changed. Your draft is here. Discard it to load the latest version.";

// Keep the draft with the note when either disclosure or pane is closed.
export function usePropertyEditor(
	target: Extract<Target, { kind: "thing" }> | null,
	content: string | undefined,
) {
	const held = useHeld(DocumentKind.contract, target ?? undefined, [] as const);
	const access = held.kind === "ready" ? held.held.can : undefined;
	const write = access?.write;
	const read = access?.read;
	const action = useAction(write);
	const current = useMemo(() => headerOf(content ?? ""), [content]);
	const [draft, setDraft] = useState<Draft | null>(null);
	const [message, setMessage] = useState("");
	const changed = draft && current?.raw !== draft.base.raw;
	const reset = () => {
		setDraft(null);
		setMessage("");
	};
	async function save() {
		if (!write || !read || !draft || changed) return;
		const next = draft.base.replace(draft.value);
		if (headerOf(next)?.raw !== next) {
			setMessage(
				"Keep the YAML fields inside the existing frontmatter delimiters.",
			);
			return;
		}
		const result = await action.run(async (ctx) => {
			const { markdown } = await read.readText({}, ctx);
			if (!markdown.startsWith(draft.base.raw)) return false;
			// Roam matches the exact header once at commit time. A concurrent
			// replacement or ambiguous match is refused; no body text is sent.
			await write.edit({ edits: [{ old: draft.base.raw, new: next }] }, ctx);
			return true;
		});
		if (result.kind === "done" && result.value) reset();
		else if (result.kind !== "busy")
			setMessage(result.kind === "failed" ? result.error : conflict);
	}
	return {
		current,
		draft,
		editable: Boolean(read && write),
		pending: action.pending,
		changed,
		message: changed ? conflict : message,
		reset,
		save,
		update(value: string) {
			const base = draft?.base ?? current;
			if (base) {
				setDraft(value === base.value ? null : { base, value });
				setMessage("");
			}
		},
	};
}

export function NoteProperties({
	note,
	editor,
}: {
	readonly note: NoteDetail;
	readonly editor: ReturnType<typeof usePropertyEditor>;
}) {
	const { draft, current, editable, pending, changed, message } = editor;
	if (draft || (editable && current)) {
		const value = draft?.value ?? current?.value ?? "";
		return (
			<>
				<textarea
					className={styles["propertySource"]}
					aria-label="Properties YAML"
					rows={Math.min(18, Math.max(3, value.split("\n").length + 1))}
					spellCheck={false}
					readOnly={!editable || pending}
					value={value}
					onChange={(e) => editor.update(e.currentTarget.value)}
				/>
				{message ? <div role="alert">{message}</div> : null}
				{draft ? (
					<div className={styles["toolbarRight"]}>
						<button
							type="button"
							className={styles["iconBtn"]}
							title="Discard changes"
							aria-label="Discard changes"
							disabled={pending}
							onClick={editor.reset}
						>
							<CloseIcon />
						</button>
						<button
							type="button"
							className={styles["iconBtn"]}
							title="Save properties"
							aria-label="Save properties"
							disabled={!editable || pending || Boolean(changed)}
							onClick={() => void editor.save()}
						>
							<CheckIcon />
						</button>
					</div>
				) : null}
			</>
		);
	}
	const entries = Object.entries(note.properties);
	return entries.length ? (
		<dl className={styles["propertiesGrid"]}>
			{entries.map(([key, value]) => (
				<div className={styles["propRow"]} key={key}>
					<dt className={styles["propKey"]}>{key}</dt>
					<dd className={styles["propVal"]}>{value}</dd>
				</div>
			))}
		</dl>
	) : (
		<div className={styles["mutedLine"]}>No properties</div>
	);
}
