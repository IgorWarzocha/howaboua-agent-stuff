import { spawnSync } from "node:child_process";

const git = (...args) =>
	spawnSync("git", args, { encoding: "utf8" }).stdout?.trim();

/** What this branch is compared with: dev for a branch off dev, main for dev itself. */
export function changedBase() {
	if (process.env.CHANGED_BASE) return process.env.CHANGED_BASE;
	const branch = git("branch", "--show-current");
	if (branch === "dev" || branch === "main") return "origin/main";
	return git("rev-parse", "--verify", "--quiet", "origin/dev")
		? "origin/dev"
		: "origin/main";
}

if (import.meta.main) console.log(changedBase());
