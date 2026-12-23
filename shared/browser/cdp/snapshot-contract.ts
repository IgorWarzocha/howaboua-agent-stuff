export type SnapshotResponseLength = "short" | "medium" | "long";

/** Lines per read. */
export const SNAPSHOT_LIMITS: Record<SnapshotResponseLength, number> = {
	short: 60,
	medium: 200,
	long: 500,
};

/** A page as text. Elements an agent can act on start with their number in brackets. */
export interface Snapshot {
	title: string;
	url: string;
	lines: string[];
}

export function positiveInteger(value: number | string, label: string): number {
	const source = String(value);
	if (!/^[1-9]\d*$/.test(source)) {
		throw new Error(`${label} must be a positive integer`);
	}
	const parsed = Number(source);
	if (!Number.isSafeInteger(parsed)) {
		throw new Error(`${label} must be a safe positive integer`);
	}
	return parsed;
}
