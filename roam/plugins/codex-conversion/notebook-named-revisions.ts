import { createHash, randomUUID } from "node:crypto";
import { arr, bool, obj, str, type Static } from "@earendil-works/pi-roam/v1";
import {
	checkJournal,
	Journal,
	type Operation,
	type Reply,
} from "./notebook-named-contract.ts";

const KEEP = 10;
const Saved = obj({
	id: str(),
	parent: str(),
	cells: Journal,
	omitted: arr(str()),
	snapshot: str(),
	digest: str(),
});
type Saved = Static<typeof Saved>;
export const Book = obj({
	created: bool(),
	versions: arr(Saved),
	candidates: arr(Saved),
	drafts: arr(Saved),
});
type Book = Static<typeof Book>;
type Mutation = Extract<
	Operation,
	{ action: "publish" | "fork" | "draft" | "open" }
>;

function checksum({
	id,
	parent,
	cells,
	omitted,
	snapshot,
}: Omit<Saved, "digest">) {
	return createHash("sha256")
		.update(
			JSON.stringify([
				id,
				parent,
				cells.map((c) => [c.source, c.output, c.state, c.from]),
				omitted,
			]),
		)
		.update(snapshot)
		.digest("hex");
}
function intact(saved: Saved) {
	return checksum(saved) === saved.digest;
}
export function history(book: Book) {
	return {
		head: book.versions[0]?.id ?? "new",
		versions: book.versions.map((v) => v.id),
		candidates: book.candidates.map((v) => v.id),
		drafts: book.drafts.map((v) => v.id),
	};
}

export function recover(book: Book, selected?: string): Reply {
	const info = history(book);
	const snapshots = [...book.versions, ...book.candidates];
	const draft = book.drafts.find((d) => d.id === selected);
	if (draft) {
		if (!intact(draft)) throw new Error("Damaged notebook journal");
		let warning =
			"Detached draft: recovered cells only; changes after the checkpoint are not in memory. Fork to publish.";
		const saved = snapshots.find((v) => v.id === draft.parent && intact(v));
		if (!saved && draft.parent !== "new")
			warning +=
				" Checkpoint " +
				draft.parent +
				" unavailable; starting with empty engine state.";
		return {
			...info,
			revision: draft.id,
			checkpoint: saved?.id ?? "new",
			cells: draft.cells,
			omitted: saved?.omitted ?? [],
			warning,
			...(saved ? { snapshot: saved.snapshot } : {}),
		};
	}
	if (selected === undefined && !book.versions.length)
		return {
			...info,
			revision: "new",
			checkpoint: "new",
			cells: [],
			omitted: [],
			warning: "",
		};
	const saved =
		selected === undefined
			? book.versions.find(intact)
			: snapshots.find((v) => v.id === selected);
	if (!saved && selected !== undefined)
		throw new Error("Unknown notebook revision");
	if (!saved || (selected !== undefined && !intact(saved))) {
		const alternatives = [...info.candidates, ...info.drafts];
		throw new Error(
			"Cannot restore " +
				(selected ?? "any published revision") +
				(alternatives.length
					? "; try opening revision: " + alternatives.join(", ")
					: "; no candidates or drafts found"),
		);
	}
	const warning =
		saved.id === info.head
			? ""
			: selected === undefined
				? "Recovered " +
					saved.id +
					" after damaged " +
					info.head +
					". Fork to publish."
				: "Detached revision; fork to publish.";
	return {
		...info,
		revision: saved.id,
		checkpoint: saved.id,
		warning,
		omitted: saved.omitted,
		snapshot: saved.snapshot,
		cells: saved.cells,
	};
}

// The keyed document change commits head comparison, publication and retention together.
export function commitBook(book: Book, op: Mutation): Reply {
	if (op.action === "open") {
		if (!book.created) book.created = true;
		return {};
	}
	if (op.action === "fork") {
		if (book.created)
			throw new Error("Notebook already exists; choose a new name");
		book.created = true;
	}
	if (!book.created) throw new Error("Unknown notebook");
	checkJournal(op.cells);
	if (op.action === "draft" && !/^draft-[a-f0-9-]{36}$/.test(op.id))
		throw new Error("Invalid draft identifier");
	const head = book.versions[0]?.id ?? "new";
	const conflict = op.action === "publish" && op.base !== head;
	const id =
		op.action === "draft"
			? op.id
			: conflict
				? "candidate-" + randomUUID()
				: "v" + ((Number(head.slice(1)) || 0) + 1);
	const row = {
		id,
		parent: op.base,
		cells: op.cells,
		omitted: op.action === "draft" ? [] : op.omitted,
		snapshot: op.action === "draft" ? "" : op.snapshot,
	};
	const destination =
		op.action === "draft"
			? book.drafts
			: conflict
				? book.candidates
				: book.versions;
	const old =
		op.action === "draft"
			? op.id
			: op.action === "publish"
				? op.draft
				: undefined;
	const index = book.drafts.findIndex((v) => v.id === old);
	if (index !== -1) book.drafts.splice(index, 1);
	destination.unshift({ ...row, digest: checksum(row) });
	if (destination.length > KEEP) destination.splice(KEEP);
	return { ...history(book), revision: id, conflict };
}
