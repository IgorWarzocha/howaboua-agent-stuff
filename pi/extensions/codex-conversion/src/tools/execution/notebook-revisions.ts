import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	realpath,
	rename,
	rm,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { acquireDirectoryLock } from "../ts-mode/directory-lock.ts";
import {
	appendDraft,
	isSnapshot,
	readDraft,
	restoreSnapshot,
	stageSnapshot,
	type SavedCell,
} from "./notebook-snapshots.ts";

export type { SavedCell } from "./notebook-snapshots.ts";

const NAME = /^[\w-]{1,64}$/;
const KEEP = 10;
type Kind = "ts" | "psychoscript-notebook";
type Options = { revision?: string | undefined };

async function shelf(agentDir: string, cwd: string, kind: Kind) {
	const env = { ...process.env };
	delete env["GIT_DIR"];
	delete env["GIT_WORK_TREE"];
	delete env["GIT_COMMON_DIR"];
	const { stdout } = await promisify(execFile)(
		"git",
		["-C", cwd, "rev-parse", "--show-toplevel"],
		{ env },
	);
	const root = await realpath(stdout.replace(/\r?\n$/, ""));
	const key = createHash("sha256").update(root).digest("hex");
	const path = join(agentDir, "named-notebooks", key, kind);
	await mkdir(path, { recursive: true, mode: 0o700 });
	return path;
}

export async function listNotebooks(agentDir: string, cwd: string, kind: Kind) {
	const entries = await readdir(await shelf(agentDir, cwd, kind), {
		withFileTypes: true,
	});
	return entries
		.filter((e) => e.isDirectory() && NAME.test(e.name))
		.map((e) => e.name)
		.sort();
}

function checkName(name: string) {
	if (!NAME.test(name))
		throw new Error("Use a short notebook name: letters, digits, _ or -");
}

async function withLock<T>(dir: string, fn: () => Promise<T>) {
	const lock = await acquireDirectoryLock(join(dir, ".revision-lock"), {
		waitMs: 15000,
		staleMs: 10000,
		pollMs: 10,
	});
	try {
		return await fn();
	} finally {
		await lock.release();
	}
}

async function history(dir: string) {
	const entries = await readdir(dir);
	const versions = entries
		.filter((id) => isSnapshot(id) && id.startsWith("v"))
		.sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
	const others = await Promise.all(
		entries
			.filter(
				(id) =>
					(isSnapshot(id) && id.startsWith("candidate-")) ||
					/^draft-[a-f0-9-]{36}$/.test(id),
			)
			.map(async (id) => ({ id, time: (await lstat(join(dir, id))).mtimeMs })),
	);
	const ids = others.sort((a, b) => b.time - a.time).map((item) => item.id);
	return {
		head: versions[0] ?? "new",
		versions,
		candidates: ids.filter((id) => id.startsWith("candidate-")),
		drafts: ids.filter((id) => id.startsWith("draft-")),
	};
}

async function prune(dir: string, ids: string[]) {
	for (const id of ids.slice(KEEP))
		await rm(join(dir, id), { recursive: true, force: true });
}

async function removeAbandonedWork(dir: string) {
	for (const entry of await readdir(dir)) {
		const match = /^\.(?:work|pending|fork)-(\d+)-[\w-]{6}$/.exec(entry);
		if (!match) continue;
		try {
			process.kill(Number(match[1]), 0);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ESRCH")
				await rm(join(dir, entry), { recursive: true, force: true }).catch(
					() => {},
				);
		}
	}
}

async function recover(dir: string, scratch: string, selected?: string) {
	await removeAbandonedWork(dir);
	const { head, versions, candidates, drafts } = await history(dir);
	const empty = async () => {
		await rm(scratch, { recursive: true, force: true });
		await mkdir(scratch, { mode: 0o700 });
	};
	if (selected !== undefined && drafts.includes(selected)) {
		const draft = await readDraft(join(dir, selected));
		let warning =
			"Detached draft: recovered cells only; changes after the checkpoint are not in memory. Fork to publish.";
		let checkpoint = draft.base;
		let omitted: string[] = [];
		if (checkpoint !== "new") {
			try {
				({ omitted } = await restoreSnapshot(join(dir, checkpoint), scratch));
			} catch {
				await empty();
				warning +=
					" Checkpoint " +
					checkpoint +
					" unavailable; starting with empty engine state.";
				checkpoint = "new";
			}
		}
		if (draft.damaged) warning += " Damaged journal tail omitted.";
		return { base: selected, checkpoint, cells: draft.cells, warning, omitted };
	}
	if (
		selected !== undefined &&
		!versions.includes(selected) &&
		!candidates.includes(selected)
	)
		throw new Error("Unknown notebook revision");
	for (const id of selected ? [selected] : versions) {
		try {
			const { cells, omitted } = await restoreSnapshot(join(dir, id), scratch);
			const warning =
				!selected && id !== head
					? "Recovered " + id + " after damaged " + head + ". Fork to publish."
					: id !== head
						? "Detached revision; fork to publish."
						: "";
			return { base: id, checkpoint: id, cells, warning, omitted };
		} catch (error) {
			if (selected || id === versions.at(-1)) {
				const alternatives = [...candidates, ...drafts];
				throw new Error(
					"Cannot restore " +
						(selected ?? "any published revision") +
						(alternatives.length
							? "; try opening revision: " + alternatives.join(", ")
							: "; no candidates or drafts found"),
					{ cause: error },
				);
			}
			await empty();
		}
	}
	return {
		base: "new",
		checkpoint: "new",
		cells: [] as SavedCell[],
		omitted: [] as string[],
		warning: "",
	};
}

export async function openRevisions(
	agentDir: string,
	cwd: string,
	kind: Kind,
	name: string,
	options: Options = {},
) {
	checkName(name);
	const root = await shelf(agentDir, cwd, kind);
	return openBook(root, kind, name, options);
}

async function openBook(
	root: string,
	kind: Kind,
	name: string,
	options: Options,
): Promise<RevisionBook> {
	const dir = join(root, name);
	if (options.revision === undefined && !existsSync(dir))
		await withLock(root, () => mkdir(dir, { recursive: true, mode: 0o700 }));
	if (!(await lstat(dir)).isDirectory())
		throw new Error("Invalid notebook directory");
	const scratch = await mkdtemp(join(dir, ".work-" + process.pid + "-"));
	const close = () => rm(scratch, { recursive: true, force: true });
	const restored = await withLock(dir, () =>
		recover(dir, scratch, options.revision),
	).catch(async (error) => {
		await close();
		throw error;
	});
	const { cells, warning } = restored;
	let { base, checkpoint, omitted } = restored;
	let draft: Awaited<ReturnType<typeof appendDraft>> | undefined;
	async function autosave() {
		if (draft) {
			try {
				draft = await appendDraft(dir, checkpoint, cells, draft);
				return draft.id;
			} catch {
				// An expired journal or a failed partial append needs a new full prefix.
				draft = undefined;
			}
		}
		return withLock(dir, async () => {
			const { drafts } = await history(dir);
			draft = await appendDraft(dir, checkpoint, cells);
			await prune(dir, [draft.id, ...drafts]);
			return draft.id;
		});
	}
	async function publish(names: string[] = []) {
		const stage = await mkdtemp(join(dir, ".pending-" + process.pid + "-"));
		try {
			await stageSnapshot(stage, scratch, base, cells, names);
			return await withLock(dir, async () => {
				const { head, versions, candidates } = await history(dir);
				const conflict = base !== head;
				const revision = conflict
					? "candidate-" + randomUUID()
					: "v" + ((Number(head.slice(1)) || 0) + 1);
				await rename(stage, join(dir, revision));
				base = checkpoint = revision;
				omitted = [...names];
				const old = draft;
				draft = undefined;
				// Publication has committed. Maintenance failure cannot turn it into a failed save.
				if (old) await rm(join(dir, old.id), { force: true }).catch(() => {});
				await prune(dir, [
					revision,
					...(conflict ? candidates : versions),
				]).catch(() => {});
				return { revision, conflict };
			});
		} finally {
			await rm(stage, { recursive: true, force: true });
		}
	}
	async function fork(
		target: string,
		names: string[] = [],
	): Promise<RevisionBook> {
		checkName(target);
		const destination = join(root, target);
		const stage = await mkdtemp(join(dir, ".fork-" + process.pid + "-"));
		try {
			const initial = join(stage, "v1");
			await mkdir(initial, { mode: 0o700 });
			await stageSnapshot(initial, scratch, base, cells, names);
			// A rename alone could replace an empty, already named notebook.
			await withLock(root, async () => {
				if (existsSync(destination))
					throw new Error("Notebook already exists; choose a new name");
				await rename(stage, destination);
			});
			return openBook(root, kind, target, { revision: "v1" });
		} finally {
			await rm(stage, { recursive: true, force: true });
		}
	}
	async function info() {
		return withLock(dir, async () => {
			const { head, versions, candidates, drafts } = await history(dir);
			return {
				name,
				kind,
				base,
				head,
				warning,
				omitted,
				versions: [...versions, ...candidates],
				drafts,
				draft: draft?.id,
			};
		});
	}
	return {
		name,
		scratch,
		cells,
		warning,
		close,
		info,
		publish,
		autosave,
		fork,
	};
}

interface RevisionBook {
	name: string;
	scratch: string;
	cells: SavedCell[];
	warning: string;
	close(): Promise<void>;
	info(): Promise<{
		name: string;
		kind: Kind;
		base: string;
		head: string;
		warning: string;
		omitted: string[];
		versions: string[];
		drafts: string[];
		draft: string | undefined;
	}>;
	publish(omitted?: string[]): Promise<{ revision: string; conflict: boolean }>;
	autosave(): Promise<string>;
	fork(target: string, omitted?: string[]): Promise<RevisionBook>;
}
