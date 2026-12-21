import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import manifest from "../package.json" with { type: "json" };
import release from "./release.json" with { type: "json" };

const root = join(import.meta.dirname, "../.sdk");
const target = join(root, release.build);
const platform = process.platform + "-" + process.arch;
const sdk = "@earendil-works/pi-roam";
if (
	manifest.devDependencies[sdk] !==
	`link:.sdk/${release.build}/node_modules/${sdk}`
)
	throw new Error(
		"Roam SDK link and release manifest must name the same build.",
	);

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
