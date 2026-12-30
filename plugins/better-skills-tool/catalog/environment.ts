// ExecutionEnv-backed filesystem helpers for howaboua.skills. No host filesystem escape.

import type { SkillEntry, SkillFiles } from "../shared/skill-files.ts";
import { parseSkillDocument } from "./frontmatter.ts";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

type UnwrapErr<T> = T extends { readonly ok: false; readonly error: infer E }
	? E
	: never;
type ListDirResult = Awaited<ReturnType<ExecutionEnv["listDir"]>>;
type FileError = UnwrapErr<ListDirResult>;
type EnvResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: FileError };

const homeCache = new WeakMap<ExecutionEnv, string>();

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

/** Thin wrapper scoping all file operations to a single `ExecutionEnv` and cancellation `Context`. */
export class EnvironmentSkills implements SkillFiles {
	readonly env: ExecutionEnv;
	readonly context: Context;
	readonly broken: { path: string; problem: string }[] = [];

	invalidSkill(path: string, problem: string) {
		if (this.broken.length < 20)
			this.broken.push({ path, problem: problem.slice(0, 512) });
	}

	constructor(env: ExecutionEnv, context: Context) {
		this.env = env;
		this.context = context;
	}

	check(): void {
		this.context.abortSignal?.throwIfAborted();
	}

	#unwrap<T>(result: EnvResult<T>): T {
		this.check();
		if (!result.ok) throw result.error;
		return result.value;
	}

	async configuredRoot(path: string, home: string | undefined) {
		if (path === "~") return home ? this.absolute(home) : undefined;
		if (path.startsWith("~/") || path.startsWith("~\\")) {
			if (!home) return undefined;
			const joined = await this.env.joinPath(
				[home, path.slice(2)],
				this.context,
			);
			this.check();
			return joined.ok ? this.absolute(joined.value) : undefined;
		}
		return this.absolute(path);
	}

	async absolute(path: string): Promise<string> {
		this.check();
		return this.#unwrap(await this.env.absolutePath(path, this.context));
	}

	async join(...parts: string[]): Promise<string> {
		this.check();
		return this.#unwrap(await this.env.joinPath(parts, this.context));
	}

	async text(path: string): Promise<string> {
		this.check();
		return this.#unwrap(await this.env.readTextFile(path, this.context));
	}

	async exists(path: string): Promise<boolean> {
		this.check();
		return this.#unwrap(await this.env.exists(path, this.context));
	}

	async canonical(path: string): Promise<string> {
		this.check();
		return this.#unwrap(await this.env.canonicalPath(path, this.context));
	}

	async optionalDocument(path: string, label: string) {
		// A missing SKILL.md is normal in a category. Avoid a remote stat
		// before every read, but never treat denied access as absence.
		this.check();
		const result = await this.env.readTextFile(path, this.context);
		this.check();
		if (!result.ok && result.error.code === "not_found") return undefined;
		return parseSkillDocument(this.#unwrap(result), label);
	}

	async document(path: string, label: string) {
		return parseSkillDocument(await this.text(path), label);
	}

	async entries(path: string): Promise<SkillEntry[]> {
		this.check();
		return this.#unwrap(await this.env.listDir(path, this.context));
	}

	async kind(
		entry: SkillEntry,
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
