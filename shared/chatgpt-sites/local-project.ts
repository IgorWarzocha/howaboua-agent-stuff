import {
	mkdir,
	open,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
	git,
	type GitOptions,
	requireGitWorktreeEnvironment,
	verifyCommitProject,
} from "./source-git.ts";
import { isRecord } from "./result.ts";

export interface ProjectContext {
	root: string;
	manifestPath: string;
}

export async function projectContext(
	projectDir: unknown,
	cwd: string,
	options: GitOptions,
): Promise<ProjectContext> {
	if (projectDir && typeof projectDir !== "string")
		throw new Error("project_dir must name a directory");
	const requested =
		typeof projectDir === "string" && projectDir
			? resolve(cwd, projectDir)
			: cwd;
	const requestedStat = await stat(requested);
	if (!requestedStat.isDirectory())
		throw new Error("project_dir must name a directory");
	let gitRoot: string | undefined;
	try {
		gitRoot = (
			await git(requested, ["rev-parse", "--show-toplevel"], options)
		).trim();
	} catch {
		options.signal?.throwIfAborted();
		// Site creation can precede Git initialization.
	}
	if (projectDir && gitRoot && resolve(gitRoot) !== requested) {
		throw new Error(
			"project_dir must be the Git repository root, not a nested directory",
		);
	}
	const root = gitRoot || requested;
	return { root, manifestPath: join(root, ".openai", "hosting.json") };
}

export async function acquireHostingLock(context: ProjectContext) {
	await mkdir(dirname(context.manifestPath), { recursive: true });
	const lockPath = join(dirname(context.manifestPath), "hosting.lock");
	const handle = await open(lockPath, "wx", 0o600).catch((error: unknown) => {
		if (error instanceof Error && "code" in error && error.code === "EEXIST")
			throw new Error(`Another Sites operation holds ${lockPath}`);
		throw error;
	});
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
}

export async function readHosting(
	context: ProjectContext,
): Promise<Record<string, unknown>> {
	try {
		const value: unknown = JSON.parse(
			await readFile(context.manifestPath, "utf8"),
		);
		if (!isRecord(value)) {
			throw new Error("manifest must contain a JSON object");
		}
		return value;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT")
			return {};
		throw new Error(
			`${context.manifestPath}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export async function persistProjectId(
	context: ProjectContext,
	projectId: string,
) {
	const manifest = await readHosting(context);
	if (manifest["project_id"] && manifest["project_id"] !== projectId) {
		throw new Error(
			`${context.manifestPath} already contains a different project_id`,
		);
	}
	manifest["project_id"] = projectId;
	await mkdir(dirname(context.manifestPath), { recursive: true });
	const temporary = `${context.manifestPath}.${process.pid}.tmp`;
	await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, {
		mode: 0o600,
	});
	await rename(temporary, context.manifestPath);
}

export function resolveProjectId(
	params: Record<string, unknown>,
	manifest: Record<string, unknown>,
) {
	const supplied = params["project_id"];
	if (supplied !== undefined && typeof supplied !== "string") {
		throw new Error("project_id must be a string");
	}
	if (
		supplied &&
		manifest["project_id"] &&
		supplied !== manifest["project_id"]
	) {
		throw new Error("project_id does not match .openai/hosting.json");
	}
	const projectId = supplied || manifest["project_id"];
	if (typeof projectId !== "string" || !projectId.trim()) {
		throw new Error("Supply project_id or set it in .openai/hosting.json");
	}
	return projectId;
}

export async function inspectCleanCommit(
	context: ProjectContext,
	projectId: string,
	options: GitOptions,
) {
	requireGitWorktreeEnvironment();

	let root: string;
	try {
		root = (
			await git(context.root, ["rev-parse", "--show-toplevel"], options)
		).trim();
	} catch {
		options.signal?.throwIfAborted();
		throw new Error("Source save requires a Git repository");
	}
	const status = await git(
		root,
		["status", "--porcelain=v1", "--untracked-files=all"],
		options,
	);
	if (status.trim())
		throw new Error("Source save requires a clean Git worktree");
	const commitSha = (
		await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], options)
	).trim();
	if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(commitSha))
		throw new Error("Could not resolve the current Git commit");
	await verifyCommitProject(root, commitSha, projectId, options);
	return { root, commitSha };
}
