// Host abstraction for ChatGPT Sites local Git and filesystem operations.
// Zero @earendil-works/pi-roam imports so TUI pi/extensions/chatgpt-sites stays standalone.
import {
	lstat,
	mkdir,
	mkdtemp,
	open,
	readFile,
	rename,
	rm,
	rmdir,
	stat,
	writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

export type RunGit = (
	cwd: string,
	args: string[],
	env?: NodeJS.ProcessEnv,
	signal?: AbortSignal,
) => Promise<string>;

export type FileKind = "file" | "directory" | "other" | "missing";

export interface GitRunOptions {
	readonly cwd: string;
	readonly args: string[];
	readonly env?: Readonly<Record<string, string | undefined>> | undefined;
	/** Strip GIT_CONFIG* and set GIT_CONFIG_NOSYSTEM=1, GIT_CONFIG_GLOBAL=/dev/null. */
	readonly isolateConfig?: boolean | undefined;
	/** Set GIT_TERMINAL_PROMPT=0 and strip GIT_TRACE*, GIT_CURL_VERBOSE, GIT_ASKPASS, GIT_SSL_NO_VERIFY. */
	readonly sanitizeRemote?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface SitesProjectHost {
	runGit(options: GitRunOptions): Promise<string>;
	resolvePath(cwd: string, target: string): Promise<string>;
	joinPath(...parts: string[]): Promise<string>;
	dirname(path: string): string;
	isAbsolute(path: string): boolean;
	fileKind(path: string): Promise<FileKind>;
	exists(path: string): Promise<boolean>;
	readText(path: string): Promise<string | undefined>;
	writeTextAtomic(path: string, content: string): Promise<void>;
	mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
	remove(
		path: string,
		options?: { recursive?: boolean; force?: boolean },
	): Promise<void>;
	makeStagingDir(parentDir: string, prefix: string): Promise<string>;
	renameDir(from: string, to: string): Promise<void>;
	acquireLock(manifestDir: string): Promise<() => Promise<void>>;
	checkWorktreeEnv(): Promise<void>;
	hasWorkProxy(): boolean;
}

export type GitOptions =
	| {
			run: RunGit;
			host?: SitesProjectHost | undefined;
			env?: NodeJS.ProcessEnv | undefined;
			signal?: AbortSignal | undefined;
	  }
	| {
			host: SitesProjectHost;
			run?: RunGit | undefined;
			env?: NodeJS.ProcessEnv | undefined;
			signal?: AbortSignal | undefined;
	  };

function isCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

/** Default Node filesystem + process.env host used by TUI pi/extensions/chatgpt-sites. */
function nodeProjectHost(
	run: RunGit,
	baseEnv?: NodeJS.ProcessEnv,
): SitesProjectHost {
	return {
		async runGit(options) {
			let env: NodeJS.ProcessEnv | undefined = baseEnv
				? { ...baseEnv }
				: undefined;
			if (options.isolateConfig || options.sanitizeRemote || options.env) {
				env = { ...(baseEnv ?? process.env) };
				if (options.isolateConfig) {
					for (const key of Object.keys(env)) {
						if (key.startsWith("GIT_CONFIG")) delete env[key];
					}
					env["GIT_CONFIG_NOSYSTEM"] = "1";
					env["GIT_CONFIG_GLOBAL"] = "/dev/null";
				}
				if (options.sanitizeRemote) {
					env["GIT_TERMINAL_PROMPT"] = "0";
					for (const key of Object.keys(env)) {
						if (key.startsWith("GIT_TRACE") || key === "GIT_CURL_VERBOSE")
							delete env[key];
					}
					delete env["GIT_ASKPASS"];
					delete env["GIT_SSL_NO_VERIFY"];
				}
				if (options.env) {
					for (const [key, value] of Object.entries(options.env)) {
						if (value === undefined) delete env[key];
						else env[key] = value;
					}
				}
			}
			return run(options.cwd, options.args, env, options.signal);
		},
		async resolvePath(cwd, target) {
			return resolve(cwd, target);
		},
		async joinPath(...parts) {
			return join(...parts);
		},
		dirname,
		isAbsolute,
		async fileKind(path) {
			try {
				const info = await stat(path);
				if (info.isDirectory()) return "directory";
				if (info.isFile()) return "file";
				return "other";
			} catch (error) {
				if (isCode(error, "ENOENT")) return "missing";
				throw error;
			}
		},
		async exists(path) {
			try {
				await lstat(path);
				return true;
			} catch (error) {
				if (isCode(error, "ENOENT")) return false;
				throw error;
			}
		},
		async readText(path) {
			try {
				return await readFile(path, "utf8");
			} catch (error) {
				if (isCode(error, "ENOENT")) return undefined;
				throw error;
			}
		},
		async writeTextAtomic(path, content) {
			await mkdir(dirname(path), { recursive: true });
			const temporary = `${path}.${process.pid}.tmp`;
			await writeFile(temporary, content, { mode: 0o600 });
			await rename(temporary, path);
		},
		async mkdir(path, options) {
			await mkdir(path, options);
		},
		async remove(path, options) {
			await rm(path, options);
		},
		async makeStagingDir(parentDir, prefix) {
			return mkdtemp(join(parentDir, prefix));
		},
		async renameDir(from, to) {
			// Reserve the destination without replacing an existing checkout.
			await mkdir(to);
			try {
				await rename(from, to);
			} catch (error) {
				await rmdir(to);
				throw error;
			}
		},
		async acquireLock(manifestDir) {
			await mkdir(manifestDir, { recursive: true });
			const lockPath = join(manifestDir, "hosting.lock");
			const handle = await open(lockPath, "wx", 0o600).catch(
				(error: unknown) => {
					if (isCode(error, "EEXIST"))
						throw new Error(`Another Sites operation holds ${lockPath}`);
					throw error;
				},
			);
			async function release() {
				try {
					await handle.close();
				} finally {
					await rm(lockPath, { force: true });
				}
			}
			try {
				await handle.writeFile(`${process.pid}\n`);
				return release;
			} catch (error) {
				await release();
				throw error;
			}
		},
		async checkWorktreeEnv() {
			const env = baseEnv ?? process.env;
			if (
				["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"].some(
					(key) => env[key],
				)
			) {
				throw new Error(
					"Unset Git directory and index overrides before using Site source",
				);
			}
		},
		hasWorkProxy() {
			const env = baseEnv ?? process.env;
			return env["CODEX_NETWORK_PROXY_ACTIVE"] === "1" && !!env["HTTPS_PROXY"];
		},
	};
}

/** Resolves an explicit `SitesProjectHost` or wraps a legacy `RunGit` callback in `nodeProjectHost`. */
export function resolveProjectHost(options: GitOptions): SitesProjectHost {
	if (options.host) return options.host;
	if (!options.run)
		throw new Error("Sites project operations require a host or run callback");
	return nodeProjectHost(options.run, options.env);
}
