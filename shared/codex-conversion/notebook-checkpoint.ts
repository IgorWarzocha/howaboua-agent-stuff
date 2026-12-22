import type { Snapshot } from "psychoscript";

export const MAX_BLOB_BYTES = 128 * 1024 * 1024;
export const AUTO_TRIM_MIN_BYTES = 64 * 1024;
export const CHECKPOINT_TRIM_MIN_BYTES = 32 * 1024;
export const AUTO_TRIM_IDLE_CELLS = 2;

export const NOTEBOOK_NAME = /^[\w-]{1,64}$/;
export function assertNotebookName(name: string) {
	if (!NOTEBOOK_NAME.test(name))
		throw new Error("Use a short notebook name: letters, digits, _ or -");
}

export function assertProfileName(name: string, kind: "profile" | "candidate") {
	if (
		!/^[\w.-]{1,80}$/.test(name) ||
		name === "." ||
		name === ".." ||
		name.startsWith("candidate-") !== (kind === "candidate")
	)
		throw new Error("Invalid " + kind + " name: " + name);
}

// Idle save allows lost placeholders that would fail only after restore.
export function assertRestorable(snapshot: Snapshot) {
	if (snapshot.records.some(({ t }) => t === "Lost" || t === "LostNative"))
		throw new Error(
			"Checkpoint not saved: live-only Psychoscript values or host functions cannot be restored. Release them or replace them with data and retry.",
		);
}
