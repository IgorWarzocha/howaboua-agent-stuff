import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RunGit } from "./shared/source-git.ts";

const runFile = promisify(execFile);
export const runGit: RunGit = async (cwd, args, env, signal) => {
	return (
		await runFile("git", args, {
			cwd,
			env,
			encoding: "utf8",
			maxBuffer: 1024 * 1024,
			timeout: 120_000,
			signal,
		})
	).stdout;
};
