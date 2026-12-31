import { randomUUID } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	type Context,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	type ExecutionEnv,
	NodeExecutionEnv,
} from "@earendil-works/pi-roam/v1/worker";
import type { FileKind, SitesProjectHost } from "./shared/host.ts";

function isAbsolutePath(path: string): boolean {
	return (
		path.startsWith("/") ||
		path.startsWith("\\") ||
		/^[A-Za-z]:[/\\]/.test(path)
	);
}

function dirnameOf(path: string): string {
	const trimmed = path.replace(/[/\\]+$/, "");
	if (!trimmed) return path.startsWith("\\") ? "\\" : "/";
	const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	if (slash < 0) return ".";
	if (slash === 0) return trimmed[0]!;
	if (slash === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3);
	return trimmed.slice(0, slash);
}

function unwrap<T, E extends Error>(
	res:
		| { readonly ok: true; readonly value: T }
		| { readonly ok: false; readonly error: E },
): T {
	if (!res.ok) throw res.error;
	return res.value;
}

/** Adapts Roam's multi-machine `ExecutionEnv` (local or remote) to `SitesProjectHost`. */
export function roamProjectHost(
	environment: ExecutionEnv,
	context: Context,
): SitesProjectHost {
	const isLocalNode =
		environment instanceof NodeExecutionEnv && environment.id === "node:local";

	const joinPath = async (...parts: string[]) =>
		unwrap(await environment.joinPath(parts, context));

	const exists = async (path: string) =>
		unwrap(await environment.exists(path, context));

	const mkdir = async (path: string, options?: { recursive?: boolean }) => {
		unwrap(await environment.createDir(path, options, context));
	};

	const remove = async (
		path: string,
		options?: { recursive?: boolean; force?: boolean },
	) => {
		unwrap(await environment.remove(path, options, context));
	};

	return {
		async runGit(options) {
			const envOverrides: Record<string, string> = {};
			if (options.isolateConfig) {
				envOverrides["GIT_CONFIG_NOSYSTEM"] = "1";
				envOverrides["GIT_CONFIG_GLOBAL"] = "/dev/null";
				envOverrides["GIT_CONFIG_PARAMETERS"] = "";
				envOverrides["GIT_CONFIG_COUNT"] = "0";
			}
			if (options.sanitizeRemote) {
				envOverrides["GIT_TERMINAL_PROMPT"] = "0";
				envOverrides["GIT_ASKPASS"] = "";
				envOverrides["GIT_SSL_NO_VERIFY"] = "";
				envOverrides["GIT_TRACE"] = "";
				envOverrides["GIT_CURL_VERBOSE"] = "";
			}
			if (options.env) {
				for (const [key, value] of Object.entries(options.env)) {
					envOverrides[key] = value ?? "";
				}
			}
			let stdout = "";
			let stderr = "";
			let bytes = 0;
			try {
				const run = await environment.exec(
					["git", ...options.args],
					{
						cwd: options.cwd,
						env: envOverrides,
						inheritEnv: true,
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
		},
		async resolvePath(cwd, target) {
			const raw = isAbsolutePath(target) ? target : await joinPath(cwd, target);
			return unwrap(await environment.absolutePath(raw, context));
		},
		joinPath,
		dirname: dirnameOf,
		isAbsolute: isAbsolutePath,
		async fileKind(path): Promise<FileKind> {
			const res = await environment.fileInfo(path, context);
			if (!res.ok) {
				if (res.error.code === "not_found") return "missing";
				throw res.error;
			}
			if (res.value.kind === "directory") return "directory";
			if (res.value.kind === "file") return "file";
			return "other";
		},
		exists,
		async readText(path) {
			const res = await environment.readTextFile(path, context);
			if (!res.ok) {
				if (res.error.code === "not_found") return undefined;
				throw res.error;
			}
			return res.value;
		},
		async writeTextAtomic(path, content) {
			await mkdir(dirnameOf(path), { recursive: true });
			const temporary = `${path}.${randomUUID().slice(0, 8)}.tmp`;
			unwrap(await environment.writeFile(temporary, content, context));
			unwrap(await environment.renameFile(temporary, path, context));
		},
		mkdir,
		remove,
		async makeStagingDir(parentDir, prefix) {
			const staging = await joinPath(
				parentDir,
				`${prefix}${randomUUID().slice(0, 12)}`,
			);
			await mkdir(staging, { recursive: false });
			return staging;
		},
		async renameDir(from, to) {
			if (await exists(to)) {
				throw Object.assign(new Error(`Destination already exists: ${to}`), {
					code: "EEXIST",
				});
			}
			unwrap(await environment.renameFile(from, to, context));
		},
		async acquireLock(manifestDir) {
			await mkdir(manifestDir, { recursive: true });
			const lockDir = await joinPath(manifestDir, "hosting.lock.d");
			const created = await environment.createDir(
				lockDir,
				{ recursive: false },
				context,
			);
			if (!created.ok) {
				throw new Error(`Another Sites operation holds ${lockDir}`);
			}
			return async () => {
				await environment.remove(
					lockDir,
					{ recursive: true, force: true },
					withAbortSignal(AbortSignal.timeout(5_000), BACKGROUND_CONTEXT),
				);
			};
		},
		async checkWorktreeEnv() {
			if (!isLocalNode) return;
			if (
				["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"].some(
					(key) => process.env[key],
				)
			) {
				throw new Error(
					"Unset Git directory and index overrides before using Site source",
				);
			}
		},
		hasWorkProxy() {
			return (
				isLocalNode &&
				process.env["CODEX_NETWORK_PROXY_ACTIVE"] === "1" &&
				!!process.env["HTTPS_PROXY"]
			);
		},
	};
}
