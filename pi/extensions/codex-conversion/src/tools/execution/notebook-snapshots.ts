import { createHash, randomUUID } from "node:crypto";
import {
	constants,
	open,
	lstat,
	mkdir,
	readFile,
	readdir,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";

export interface SavedCell {
	source: string;
	output: string;
	state: "running" | "done" | "error" | "terminated" | "edited";
	from?: number;
}

function parseCells(value: unknown): SavedCell[] {
	if (
		!Array.isArray(value) ||
		!value.every(
			(cell) =>
				cell &&
				typeof cell.source === "string" &&
				typeof cell.output === "string" &&
				["running", "done", "error", "terminated", "edited"].includes(
					cell.state,
				) &&
				(cell.from === undefined ||
					(Number.isSafeInteger(cell.from) && cell.from > 0)),
		)
	)
		throw new Error("Invalid notebook cells");
	return value;
}

export function isSnapshot(id: string): boolean {
	return /^(?:v[1-9]\d{0,14}|candidate-[a-f0-9-]{36})$/.test(id);
}

async function regularFile(path: string) {
	if (!(await lstat(path)).isFile())
		throw new Error("Unexpected notebook file type");
	return readFile(path);
}

// Copy and hash the same bytes. Never hard-link an engine's mutable working
// files into a revision, or follow a link out of the snapshot.
async function copyEngine(
	source: string,
	target: string,
	metadata: Buffer,
	saving: boolean,
) {
	const hash = createHash("sha256")
		.update(JSON.stringify([metadata.length]))
		.update(metadata);
	async function visit(from: string, to: string) {
		if (!(await lstat(from)).isDirectory())
			throw new Error("Invalid notebook engine directory");
		await mkdir(to, { recursive: true, mode: 0o700 });
		for (const name of (await readdir(from)).sort()) {
			const path = join(from, name);
			const dest = join(to, name);
			hash.update(JSON.stringify(name));
			if ((await lstat(path)).isDirectory()) {
				hash.update("{");
				await visit(path, dest);
				hash.update("}");
			} else {
				const bytes = await regularFile(path);
				hash.update(JSON.stringify([bytes.length])).update(bytes);
				await writeFile(dest, bytes, {
					flag: "wx",
					mode: 0o600,
					flush: saving,
				});
			}
		}
	}
	await visit(source, target);
	return hash.digest("hex");
}

export async function stageSnapshot(
	stage: string,
	scratch: string,
	parent: string,
	cells: SavedCell[],
	omitted: string[],
) {
	const metadata = Buffer.from(JSON.stringify({ parent, cells, omitted }));
	const checksum = await copyEngine(
		scratch,
		join(stage, "engine"),
		metadata,
		true,
	);
	await writeFile(join(stage, "cells.json"), metadata, {
		mode: 0o600,
		flush: true,
	});
	await writeFile(join(stage, "checksum"), checksum, {
		mode: 0o600,
		flush: true,
	});
}

export async function restoreSnapshot(dir: string, scratch: string) {
	if (!(await lstat(dir)).isDirectory())
		throw new Error("Invalid notebook revision");
	const metadata = await regularFile(join(dir, "cells.json"));
	const checksum = await regularFile(join(dir, "checksum"));
	if (
		(await copyEngine(join(dir, "engine"), scratch, metadata, false)) !==
		checksum.toString()
	)
		throw new Error("Damaged notebook revision");
	const { cells, omitted } = JSON.parse(metadata.toString());
	if (
		!Array.isArray(omitted) ||
		!omitted.every((name) => typeof name === "string")
	)
		throw new Error("Invalid notebook omissions");
	return { cells: parseCells(cells), omitted: omitted as string[] };
}

// One writer per journal. The initial record is self-contained so retention
// of the engine checkpoint never controls availability of the transcript.
export async function appendDraft(
	dir: string,
	base: string,
	cells: SavedCell[],
	previous?: { id: string; count: number },
) {
	const id = previous?.id ?? "draft-" + randomUUID();
	const payload = JSON.stringify({
		base,
		start: previous?.count ?? 0,
		cells: cells.slice(previous?.count ?? 0),
	});
	const digest = createHash("sha256").update(payload).digest("hex");
	const handle = await open(
		join(dir, id),
		previous
			? constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW
			: "wx",
		0o600,
	);
	try {
		// Drafts survive process exit; only explicit snapshots flush to disk.
		await handle.writeFile(digest + " " + payload + "\n");
		if (!(await handle.stat()).nlink)
			throw new Error("Journal expired during save");
	} finally {
		await handle.close();
	}
	return { id, count: cells.length };
}

export async function readDraft(path: string) {
	const lines = (await regularFile(path)).toString().split("\n");
	let damaged = lines.pop() !== "";
	const cells: SavedCell[] = [];
	let base: string | undefined;
	for (const line of lines) {
		const payload = line.slice(65);
		if (
			createHash("sha256").update(payload).digest("hex") !== line.slice(0, 64)
		) {
			damaged = true;
			break;
		}
		const entry = JSON.parse(payload);
		if (
			typeof entry.base !== "string" ||
			(entry.base !== "new" && !isSnapshot(entry.base)) ||
			(base !== undefined && entry.base !== base) ||
			entry.start !== cells.length
		)
			throw new Error("Invalid notebook journal");
		base = entry.base;
		for (const cell of parseCells(entry.cells)) cells.push(cell);
	}
	if (!base) throw new Error("Damaged notebook journal");
	return { cells, base, damaged };
}
