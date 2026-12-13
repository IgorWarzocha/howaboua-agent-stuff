import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildPiExtension } from "./build-pi-extension.mjs";

export async function preparePublishDirectory(source, pkg, release, output) {
	const cwd = resolve(source, pkg.publishConfig?.directory ?? ".");
	console.log(`\nPreflight ${pkg.name}@${pkg.version}`);
	execFileSync(
		"npm",
		[
			"publish",
			"--dry-run",
			"--foreground-scripts",
			"--ignore-scripts=false",
			"--access",
			release.access,
			"--tag",
			release.tag,
		],
		{ cwd, stdio: "inherit" },
	);
	if (pkg.pi?.extensions?.length) return buildPiExtension(cwd, output);

	// Changesets skips symlinked workspaces. Point npm at the original package.
	mkdirSync(output);
	writeFileSync(
		join(output, "package.json"),
		JSON.stringify({
			name: pkg.name,
			version: pkg.version,
			publishConfig: { directory: cwd },
		}),
	);
}
