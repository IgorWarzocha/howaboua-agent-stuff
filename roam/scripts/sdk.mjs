import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import release from "./release.json" with { type: "json" };

const root = join(import.meta.dirname, "../.sdk");
const target = join(root, release.build);
const platform = process.platform + "-" + process.arch;

async function unpack(piece, directory) {
	if (!piece) throw new Error("Unsupported Roam build platform: " + platform);
	const response = await fetch(
		"https://dl.earendil.com/pi-roam/stable/files/" + piece.file,
	);
	if (!response.ok) throw new Error(piece.file + ": " + response.status);
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (
		bytes.length !== piece.size ||
		createHash("sha256").update(bytes).digest("hex") !== piece.sha256
	)
		throw new Error("Unexpected Roam archive: " + piece.file);
	mkdirSync(directory, { recursive: true });
	const archive = join(directory, piece.file);
	writeFileSync(archive, bytes);
	execFileSync("tar", ["-xzf", archive, "-C", directory]);
	rmSync(archive);
}

if (!existsSync(target)) {
	mkdirSync(root, { recursive: true });
	const stage = mkdtempSync(join(root, ".build-"));
	try {
		await unpack(release.pieces["pi-roam"], stage);
		await unpack(release.pieces.node[platform], join(stage, "node"));
		await unpack(release.pieces.piEnv[platform], join(stage, "pi-env"));
		execFileSync(join(stage, "bin/pi-roam"), ["--version"], {
			stdio: "inherit",
		});
		renameSync(stage, target);
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}

// The host peer isn't on npm. Resolve declarations and CLI from one release.
for (const [name, source] of [
	["@earendil-works/pi-roam", "node_modules/@earendil-works/pi-roam"],
	[".bin/pi-roam", "bin/pi-roam"],
]) {
	const link = join(import.meta.dirname, "../node_modules", name);
	mkdirSync(dirname(link), { recursive: true });
	if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink())
		rmSync(link);
	symlinkSync(relative(dirname(link), join(target, source)), link);
}
