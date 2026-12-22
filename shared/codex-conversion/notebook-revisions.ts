import { randomUUID } from "node:crypto";

export const REVISION_LIMIT = 10;

export function publishRevision(base: string, head: string) {
	const conflict = base !== head;
	const revision = conflict
		? "candidate-" + randomUUID()
		: "v" + ((Number(head.slice(1)) || 0) + 1);
	return { revision, conflict };
}

export function draftWarning(missingCheckpoint?: string) {
	let warning =
		"Detached draft: recovered cells only; changes after the checkpoint are not in memory. Fork to publish.";
	if (missingCheckpoint !== undefined)
		warning +=
			" Checkpoint " +
			missingCheckpoint +
			" unavailable; starting with empty engine state.";
	return warning;
}

export function revisionWarning(id: string, head: string, selected: boolean) {
	if (id === head) return "";
	return selected
		? "Detached revision; fork to publish."
		: "Recovered " + id + " after damaged " + head + ". Fork to publish.";
}

export function restoreFailure(
	selected: string | undefined,
	candidates: string[],
	drafts: string[],
) {
	const alternatives = [...candidates, ...drafts];
	return (
		"Cannot restore " +
		(selected ?? "any published revision") +
		(alternatives.length
			? "; try opening revision: " + alternatives.join(", ")
			: "; no candidates or drafts found")
	);
}
