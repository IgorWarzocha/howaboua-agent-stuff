import type { RunGit } from "./shared/source-git.ts";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

export function gitForContext(
	environment: NodeExecutionEnv,
	context: Context,
): RunGit {
	return async (cwd, args, env = process.env) => {
		let stdout = "";
		let stderr = "";
		let bytes = 0;
		try {
			const run = await environment.exec(
				["git", ...args],
				{
					cwd,
					env: Object.fromEntries(
						Object.entries(env).filter(
							(entry): entry is [string, string] => entry[1] !== undefined,
						),
					),
					inheritEnv: false,
					timeout: 120_000,
					onOutput(text, _context, info) {
						bytes += Buffer.byteLength(text);
						if (bytes > 1024 * 1024)
							throw new Error("Git output exceeded the 1 MiB limit");
						if (info.stream === "stdout") stdout += text;
						else stderr += text;
					},
				},
				context,
			);
			if (!run.ok) throw run.error;
			const result = run.value;
			if (result.exitCode !== 0)
				throw Object.assign(new Error("Git command failed"), {
					code: result.exitCode,
					stderr,
					stdout,
				});
			return stdout;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			if (error instanceof Error && "code" in error) throw error;
			throw new Error("Git command failed");
		}
	};
}
