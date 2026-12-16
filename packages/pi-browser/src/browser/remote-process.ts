import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { artifactDirectory } from "./artifacts.js";

const OUTPUT_LIMIT_BYTES = 8 * 1_024 * 1_024;
const SSH_CONTROL_PERSIST_SECONDS = "300";
// Leave room for OpenSSH's temporary bind suffix within macOS's 104-byte SUN_LEN.
const SSH_CONTROL_PATH_MAX_BYTES = 84;
const IS_WINDOWS = process.platform === "win32";

export interface ProcessResult {
	code: number;
	stderr: string;
	stdout: string;
}

export function abortReason(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new Error("Remote browser operation aborted");
}

async function ensureSshControlDirectory(): Promise<string | undefined> {
	if (IS_WINDOWS) return undefined;
	const directory = join(artifactDirectory(), "ssh");
	try {
		await mkdir(directory, { recursive: true, mode: 0o700 });
		const info = await lstat(directory);
		const uid = process.getuid?.();
		if (
			info.isSymbolicLink() ||
			!info.isDirectory() ||
			uid === undefined ||
			info.uid !== uid
		) {
			return undefined;
		}
		if ((info.mode & 0o077) !== 0) await chmod(directory, 0o700);
		return directory;
	} catch {
		return undefined;
	}
}

export async function sshControlArgs(
	host: string,
	signal?: AbortSignal,
): Promise<string[]> {
	if (signal?.aborted) throw abortReason(signal);
	const directory = await ensureSshControlDirectory();
	if (!directory) return [];
	const hash = createHash("sha256").update(host).digest("hex").slice(0, 16);
	const controlPath = join(directory, `c-${hash}`);
	if (
		/[\s"'%]/.test(controlPath) ||
		Buffer.byteLength(controlPath) > SSH_CONTROL_PATH_MAX_BYTES
	) {
		return [];
	}
	return [
		"-o",
		"ControlMaster=auto",
		"-o",
		`ControlPersist=${SSH_CONTROL_PERSIST_SECONDS}`,
		"-o",
		`ControlPath=${controlPath}`,
	];
}

export function runProgram(
	command: string,
	args: string[],
	input: string | undefined,
	signal?: AbortSignal,
): Promise<ProcessResult> {
	if (signal?.aborted) return Promise.reject(abortReason(signal));
	return new Promise((resolveValue, reject) => {
		const child = spawn(command, args, {
			stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		const stdoutDecoder = new StringDecoder("utf8");
		const stderrDecoder = new StringDecoder("utf8");
		let bytes = 0;
		let settled = false;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const running = () => child.exitCode === null && child.signalCode === null;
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
		const abort = () => {
			if (running()) child.kill("SIGTERM");
			killTimer = setTimeout(() => {
				if (running()) child.kill("SIGKILL");
			}, 1_000);
			killTimer.unref?.();
		};
		const append = (target: "stderr" | "stdout", chunk: Buffer) => {
			bytes += chunk.length;
			if (bytes > OUTPUT_LIMIT_BYTES) {
				if (running()) child.kill("SIGKILL");
				finish(() => reject(new Error("Remote browser output exceeded 8 MiB")));
				return;
			}
			if (target === "stdout") stdout += stdoutDecoder.write(chunk);
			else stderr += stderrDecoder.write(chunk);
		};
		child.stdout?.on("data", (chunk: Buffer) => append("stdout", chunk));
		child.stderr?.on("data", (chunk: Buffer) => append("stderr", chunk));
		child.on("error", (error) => finish(() => reject(error)));
		child.on("close", (code) =>
			finish(() => {
				stdout += stdoutDecoder.end();
				stderr += stderrDecoder.end();
				if (signal?.aborted) {
					reject(abortReason(signal));
					return;
				}
				resolveValue({
					code: code ?? 1,
					stderr: stderr.trim(),
					stdout: stdout.trim(),
				});
			}),
		);
		if (input !== undefined) child.stdin?.end(input);
		signal?.addEventListener("abort", abort, { once: true });
	});
}
