// ExecutionEnv-backed filesystem helpers for howaboua.skills. No host filesystem escape.

import { posix, win32 } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

type UnwrapOk<T> = T extends { readonly ok: true; readonly value: infer V }
	? V
	: never;
type UnwrapErr<T> = T extends { readonly ok: false; readonly error: infer E }
	? E
	: never;
type ListDirResult = Awaited<ReturnType<ExecutionEnv["listDir"]>>;
type FileInfo = UnwrapOk<ListDirResult>[number];
type FileError = UnwrapErr<ListDirResult>;
type EnvResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: FileError };

const homeCache = new WeakMap<ExecutionEnv, string>();

function unwrap<T>(result: EnvResult<T>, context: Context): T {
	context.abortSignal?.throwIfAborted();
	if (!result.ok) throw result.error;
	return result.value;
}

/** Lexically inspect whether `path` is absolute (POSIX or Windows). */
export function isAbsolute(path: string): boolean {
	return posix.isAbsolute(path) || win32.isAbsolute(path);
}

function pathStyle(path: string) {
	return /^[A-Za-z]:[\\/]|^\\\\/.test(path) ? win32 : posix;
}

/** Relative path from `root` to `path` with forward slashes. */
export function relative(root: string, path: string): string {
	return pathStyle(root).relative(root, path).replaceAll("\\", "/");
}

/** Whether `path` lies inside (or equals) `root`. */
export function isWithin(root: string, path: string): boolean {
	const child = relative(root, path);
	return (
		child === "" ||
		(child !== ".." && !child.startsWith("../") && !isAbsolute(child))
	);
}

/** Resolve the user's home directory inside `env` (cached weakly per `env`). Never escapes to host `homedir()`. */
export async function resolveEnvHome(
	env: ExecutionEnv,
	context: Context,
): Promise<string | undefined> {
	const cached = homeCache.get(env);
	if (cached !== undefined) return cached;
	let out = "";
	try {
		const res = await env.exec(
			'printf %s "$HOME"',
			{
				timeout: 5000,
				onOutput: (chunk, _ctx, info) => {
					if (info.stream === "stdout") out += chunk;
				},
			},
			context,
		);
		context.abortSignal?.throwIfAborted();
		if (res.ok && res.value.exitCode === 0) {
			const trimmed = out.trim();
			if (trimmed) {
				homeCache.set(env, trimmed);
				return trimmed;
			}
		}
	} catch (error) {
		if (context.abortSignal?.aborted) throw error;
		// Leave uncached so transient failures retry on the next lookup.
	}
	return undefined;
}

/** Expand a leading `~` or `~/` path inside `env`'s namespace. */
export async function expandHomePath(
	env: ExecutionEnv,
	rawPath: string,
	home: string | undefined,
	context: Context,
): Promise<string | undefined> {
	if (rawPath === "~") return home;
	if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
		if (!home) return undefined;
		const rest = rawPath.slice(2);
		const joined = await env.joinPath([home, rest], context);
		return joined.ok ? joined.value : undefined;
	}
	return rawPath;
}

/** Thin wrapper scoping all file operations to a single `ExecutionEnv` and cancellation `Context`. */
export class SkillFiles {
	readonly env: ExecutionEnv;
	readonly context: Context;

	constructor(env: ExecutionEnv, context: Context) {
		this.env = env;
		this.context = context;
	}

	check(): void {
		this.context.abortSignal?.throwIfAborted();
	}

	unwrap<T>(result: EnvResult<T>): T {
		return unwrap(result, this.context);
	}

	async absolute(path: string): Promise<string> {
		this.check();
		return this.unwrap(await this.env.absolutePath(path, this.context));
	}

	async join(...parts: string[]): Promise<string> {
		this.check();
		return this.unwrap(await this.env.joinPath(parts, this.context));
	}

	async text(path: string): Promise<string> {
		this.check();
		return this.unwrap(await this.env.readTextFile(path, this.context));
	}

	async exists(path: string): Promise<boolean> {
		this.check();
		return this.unwrap(await this.env.exists(path, this.context));
	}

	async canonical(path: string): Promise<string> {
		this.check();
		return this.unwrap(await this.env.canonicalPath(path, this.context));
	}

	async entries(path: string): Promise<FileInfo[]> {
		this.check();
		return this.unwrap(await this.env.listDir(path, this.context))
			.sort((a, b) => a.name.localeCompare(b.name))
			.filter((entry) => !entry.name.startsWith("."));
	}

	async kind(
		entry: FileInfo,
		path: string,
	): Promise<"file" | "directory" | undefined> {
		if (entry.kind !== "symlink") return entry.kind;
		const canonical = await this.optionalCanonical(path);
		if (!canonical) return undefined;
		const result = await this.env.fileInfo(canonical, this.context);
		this.check();
		if (!result.ok) {
			if (
				result.error.code === "not_found" ||
				result.error.code === "not_directory"
			)
				return undefined;
			throw result.error;
		}
		return result.value.kind === "symlink" ? undefined : result.value.kind;
	}

	async optionalCanonical(path: string): Promise<string | undefined> {
		this.check();
		const result = await this.env.canonicalPath(path, this.context);
		this.check();
		if (result.ok) return result.value;
		if (
			result.error.code === "not_found" ||
			result.error.code === "not_directory"
		)
			return undefined;
		throw result.error;
	}
}
