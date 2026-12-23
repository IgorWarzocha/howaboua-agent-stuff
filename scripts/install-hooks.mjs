import { spawnSync } from "node:child_process";

// Runs with every install. GitHub's own pushes must not start the hook,
// and a source archive has no Git to configure.
if (!process.env.CI)
	spawnSync("git", ["config", "core.hooksPath", ".githooks"], {
		stdio: "ignore",
	});
