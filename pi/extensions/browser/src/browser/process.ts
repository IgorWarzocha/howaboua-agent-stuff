import { spawn } from "node:child_process";

const PROCESS_OUTPUT_LIMIT = 1 * 1_024 * 1_024;

interface ProcessResult {
	code: number;
	stdout: string;
	stderr: string;
}

function abortReason(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new Error("Browser launch aborted");
}

export function runProcess(
	command: string,
	args: string[],
	signal?: AbortSignal,
	env?: NodeJS.ProcessEnv,
): Promise<ProcessResult> {
	if (signal?.aborted) return Promise.reject(abortReason(signal));
	return new Promise((resolveValue, reject) => {
		const child = spawn(command, args, {
			stdio: ["ignore", "pipe", "pipe"],
			env,
		});
		let stdout = "";
		let stderr = "";
		let bytes = 0;
		let settled = false;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const cleanup = () => {
			if (killTimer) clearTimeout(killTimer);
			signal?.removeEventListener("abort", abort);
		};
		const finish = (action: () => void) => {
			if (settled) return;
			settled = true;
			cleanup();
			action();
		};
		const running = () => child.exitCode === null && child.signalCode === null;
		const abort = () => {
			if (running()) child.kill("SIGTERM");
			killTimer = setTimeout(() => {
				if (running()) child.kill("SIGKILL");
			}, 1_000);
			killTimer.unref?.();
		};
		const append = (target: "stdout" | "stderr", chunk: Buffer) => {
			bytes += chunk.length;
			if (bytes > PROCESS_OUTPUT_LIMIT) {
				if (running()) child.kill("SIGKILL");
				finish(() => reject(new Error("Browser launch output exceeded 1 MiB")));
				return;
			}
			if (target === "stdout") stdout += chunk.toString("utf8");
			else stderr += chunk.toString("utf8");
		};
		child.stdout.on("data", (chunk: Buffer) => append("stdout", chunk));
		child.stderr.on("data", (chunk: Buffer) => append("stderr", chunk));
		child.on("error", (error) => finish(() => reject(error)));
		child.on("close", (code) =>
			finish(() => {
				if (signal?.aborted) {
					reject(abortReason(signal));
					return;
				}
				resolveValue({
					code: code ?? 1,
					stdout: stdout.trim(),
					stderr: stderr.trim(),
				});
			}),
		);
		signal?.addEventListener("abort", abort, { once: true });
	});
}
