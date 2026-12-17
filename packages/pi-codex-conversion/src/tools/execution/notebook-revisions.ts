import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	realpath,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";

export interface SavedCell {
	source: string;
	output: string;
	state: "running" | "done" | "error" | "terminated";
	from?: number;
}

async function digest(directory: string) {
	const hash = createHash("sha256");
	const entries = await readdir(directory, {
		recursive: true,
		withFileTypes: true,
	});
	const files: string[] = [];
	for (const entry of entries) {
		if (entry.isDirectory()) continue;
		if (!entry.isFile()) throw new Error("Unexpected notebook file type");
		const file = relative(directory, join(entry.parentPath, entry.name));
		if (file !== "checksum") files.push(file);
	}
	for (const file of files.sort()) {
		const bytes = await readFile(join(directory, file));
		hash.update(JSON.stringify([file, bytes.length])).update(bytes);
	}
	return hash.digest("hex");
}

export async function openRevisions(
	agentDir: string,
	cwd: string,
	kind: string,
	name: string,
) {
	if (!/^[\w-]{1,64}$/.test(name))
		throw new Error("Use a short notebook name: letters, digits, _ or -");
	const { stdout } = await promisify(execFile)("git", [
		"-C",
		cwd,
		"rev-parse",
		"--show-toplevel",
	]);
	const root = await realpath(stdout.replace(/\r?\n$/, ""));
	const key = createHash("sha256").update(root).digest("hex");
	const dir = join(agentDir, "notebook-workshop", key, kind, name);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const entries = await readdir(dir);
	const versions = entries
		.filter((id) => /^v[1-9]\d*$/.test(id))
		.sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
	const selected = process.env["PI_WORKSHOP_REVISION"];
	if (
		selected &&
		(!/^(v[1-9]\d*|candidate-[a-f0-9-]+)$/.test(selected) ||
			!entries.includes(selected))
	)
		throw new Error("Unknown notebook revision");
	let base = "new";
	const incomplete = new Error("Incomplete notebook revision");
	let cells: SavedCell[] = [];
	for (const id of selected ? [selected] : versions) {
		const path = join(dir, id);
		try {
			if (
				(await digest(path)) !==
				(await readFile(join(path, "checksum"), "utf8"))
			)
				throw incomplete;
			const saved = JSON.parse(
				await readFile(join(path, "cells.json"), "utf8"),
			);
			if (!Array.isArray(saved.cells)) throw new Error("Invalid cells");
			cells = saved.cells;
			base = id;
			break;
		} catch (error) {
			if (
				selected ||
				id === versions.at(-1) ||
				(error !== incomplete &&
					(error as NodeJS.ErrnoException).code !== "ENOENT")
			)
				throw error;
		}
	}
	const scratch = await mkdtemp(join(dir, ".work-"));
	const close = () => rm(scratch, { recursive: true, force: true });
	try {
		if (base !== "new")
			await cp(join(dir, base, "engine"), scratch, { recursive: true });
	} catch (error) {
		await close();
		throw error;
	}
	let next = Number(versions[0]?.slice(1) ?? 0) + 1;
	let detached = base !== (versions[0] ?? "new");
	const warning =
		!selected && versions.length && base !== versions[0]
			? "Recovered " + base + " after damaged " + versions[0]
			: "";
	return {
		scratch,
		cells,
		warning,
		close,
		info: async () => ({
			name,
			kind,
			base,
			warning,
			versions: (await readdir(dir)).filter((id) =>
				/^(v\d+|candidate-)/.test(id),
			),
		}),
		async publish() {
			const stage = await mkdtemp(join(dir, ".pending-"));
			try {
				await cp(scratch, join(stage, "engine"), { recursive: true });
				await writeFile(
					join(stage, "cells.json"),
					JSON.stringify({ parent: base, cells }),
				);
				await writeFile(join(stage, "checksum"), await digest(stage));
				// A committed directory is never empty. Atomic rename cannot replace
				// another writer's populated slot, even when both started at v0.
				let target = "v" + next;
				if (!detached) {
					try {
						await rename(stage, join(dir, target));
						next++;
					} catch (error) {
						if (
							!["ENOTEMPTY", "EEXIST"].includes(
								(error as NodeJS.ErrnoException).code ?? "",
							)
						)
							throw error;
						detached = true;
					}
				}
				if (detached) {
					target = "candidate-" + randomUUID();
					await rename(stage, join(dir, target));
				}
				base = target;
				return { revision: target, conflict: detached };
			} finally {
				await rm(stage, { recursive: true, force: true });
			}
		},
	};
}
