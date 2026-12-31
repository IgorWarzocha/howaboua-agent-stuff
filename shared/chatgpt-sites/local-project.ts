import {
	type GitOptions,
	resolveProjectHost,
	type SitesProjectHost,
} from "./host.ts";
import { isRecord } from "./result.ts";
import {
	git,
	requireGitWorktreeEnvironment,
	verifyCommitProject,
} from "./source-git.ts";

export interface ProjectContext {
	root: string;
	manifestPath: string;
	host: SitesProjectHost;
}

export async function projectContext(
	projectDir: unknown,
	cwd: string,
	options: GitOptions,
): Promise<ProjectContext> {
	if (projectDir && typeof projectDir !== "string")
		throw new Error("project_dir must name a directory");
	const host = resolveProjectHost(options);
	const resolvedOptions: GitOptions = { ...options, host };
	const requested =
		typeof projectDir === "string" && projectDir
			? await host.resolvePath(cwd, projectDir)
			: cwd;
	const kind = await host.fileKind(requested);
	if (kind !== "directory")
		throw new Error("project_dir must name a directory");
	let gitRoot: string | undefined;
	try {
		gitRoot = (
			await git(requested, ["rev-parse", "--show-toplevel"], resolvedOptions)
		).trim();
	} catch {
		options.signal?.throwIfAborted();
		// Site creation can precede Git initialization.
	}
	if (
		projectDir &&
		gitRoot &&
		(await host.resolvePath(cwd, gitRoot)) !== requested
	) {
		throw new Error(
			"project_dir must be the Git repository root, not a nested directory",
		);
	}
	const root = gitRoot || requested;
	return {
		root,
		manifestPath: await host.joinPath(root, ".openai", "hosting.json"),
		host,
	};
}

export async function acquireHostingLock(context: ProjectContext) {
	return context.host.acquireLock(context.host.dirname(context.manifestPath));
}

export async function readHosting(
	context: ProjectContext,
): Promise<Record<string, unknown>> {
	try {
		const raw = await context.host.readText(context.manifestPath);
		if (raw === undefined) return {};
		const value: unknown = JSON.parse(raw);
		if (!isRecord(value)) {
			throw new Error("manifest must contain a JSON object");
		}
		return value;
	} catch (error) {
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
	await context.host.writeTextAtomic(
		context.manifestPath,
		`${JSON.stringify(manifest, null, 2)}\n`,
	);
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
	const resolvedOptions: GitOptions = { ...options, host: context.host };
	await requireGitWorktreeEnvironment(context.host);

	let root: string;
	try {
		root = (
			await git(context.root, ["rev-parse", "--show-toplevel"], resolvedOptions)
		).trim();
	} catch {
		options.signal?.throwIfAborted();
		throw new Error("Source save requires a Git repository");
	}
	const status = await git(
		root,
		["status", "--porcelain=v1", "--untracked-files=all"],
		resolvedOptions,
	);
	if (status.trim())
		throw new Error("Source save requires a clean Git worktree");
	const commitSha = (
		await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], resolvedOptions)
	).trim();
	if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(commitSha))
		throw new Error("Could not resolve the current Git commit");
	await verifyCommitProject(root, commitSha, projectId, resolvedOptions);
	return { root, commitSha };
}
