import {
	type GitOptions,
	type GitRunOptions,
	resolveProjectHost,
	type RunGit,
	type SitesProjectHost,
} from "./host.ts";
import { isRecord } from "./result.ts";

export type { GitOptions, RunGit };

const manifestPath = ".openai/hosting.json";

export function git(
	cwd: string,
	args: string[],
	options: GitOptions,
	extra?: Pick<GitRunOptions, "env" | "isolateConfig" | "sanitizeRemote">,
) {
	options.signal?.throwIfAborted();
	const host = resolveProjectHost(options);
	if (!host.isAbsolute(cwd))
		throw new Error("Git working directory must be absolute");
	return host.runGit({
		cwd,
		args,
		...(extra?.env ? { env: extra.env } : {}),
		...(extra?.isolateConfig ? { isolateConfig: true } : {}),
		...(extra?.sanitizeRemote ? { sanitizeRemote: true } : {}),
		...(options.signal ? { signal: options.signal } : {}),
	});
}

export function requireGitWorktreeEnvironment(host: SitesProjectHost) {
	return host.checkWorktreeEnv();
}

export async function verifyCommitProject(
	root: string,
	commitSha: string,
	projectId: string,
	options: GitOptions,
	extra?: Pick<GitRunOptions, "isolateConfig">,
) {
	const entry = await git(
		root,
		["ls-tree", commitSha, "--", manifestPath],
		options,
		extra,
	);
	if (!/^100(?:644|755) blob /.test(entry)) {
		throw new Error(`Site source must commit a regular ${manifestPath} file`);
	}
	const source = await git(
		root,
		["show", `${commitSha}:${manifestPath}`],
		options,
		extra,
	);
	let manifest: unknown;
	try {
		manifest = JSON.parse(source);
	} catch {
		throw new Error(`Committed ${manifestPath} must contain valid JSON`);
	}
	if (!isRecord(manifest) || manifest["project_id"] !== projectId) {
		throw new Error(
			`Committed ${manifestPath} does not match the selected Site`,
		);
	}
}

export async function newCheckoutPath(
	projectDir: unknown,
	cwd: string,
	host: SitesProjectHost,
) {
	if (typeof projectDir !== "string" || !projectDir.trim()) {
		throw new Error("site.open requires project_dir for a new local directory");
	}
	const destination = await host.resolvePath(cwd, projectDir);
	if (await host.exists(destination)) {
		throw new Error("site.open requires a directory that does not exist yet");
	}
	return destination;
}

export async function openSource(
	destination: string,
	projectId: string,
	credential: unknown,
	options: GitOptions,
) {
	const host = resolveProjectHost(options);
	const resolvedOptions: GitOptions = { ...options, host };
	await requireGitWorktreeEnvironment(host);
	const root = await host.makeStagingDir(
		host.dirname(destination),
		".sites-open-",
	);
	try {
		const isolated = { isolateConfig: true } as const;
		await git(root, ["init", "--template="], resolvedOptions, isolated);
		const remote = await sourceRemote(root, credential, resolvedOptions);
		await remote.run([
			"fetch",
			"--no-tags",
			"--no-recurse-submodules",
			remote.url,
			remote.ref,
		]);
		const commitSha = (
			await git(
				root,
				["rev-parse", "--verify", "FETCH_HEAD^{commit}"],
				resolvedOptions,
				isolated,
			)
		).trim();
		await verifyCommitProject(
			root,
			commitSha,
			projectId,
			resolvedOptions,
			isolated,
		);
		await git(
			root,
			[
				"-c",
				"core.hooksPath=/dev/null",
				"checkout",
				"-b",
				remote.branch,
				commitSha,
			],
			resolvedOptions,
			isolated,
		);
		options.signal?.throwIfAborted();
		await host.renameDir(root, destination);
		return {
			project_id: projectId,
			checkout_path: destination,
			commit_sha: commitSha,
		};
	} finally {
		await host.remove(root, { recursive: true, force: true });
	}
}

export async function pushCommit(
	root: string,
	commitSha: string,
	credential: unknown,
	options: GitOptions,
) {
	const remote = await sourceRemote(root, credential, options, true);
	await remote.run([
		"push",
		"--no-verify",
		"--no-follow-tags",
		"--no-signed",
		"--recurse-submodules=no",
		"--porcelain",
		remote.url,
		`${commitSha}:${remote.ref}`,
	]);
}

async function sourceRemote(
	root: string,
	credential: unknown,
	options: GitOptions,
	push = false,
) {
	const { url, branch, token } = parseCredential(credential);
	const ref = `refs/heads/${branch}`;
	await git(root, ["check-ref-format", ref], options).catch(() => {
		options.signal?.throwIfAborted();
		throw new Error("Sites returned an invalid source branch");
	});
	const rewritten = (
		await git(root, ["ls-remote", "--get-url", url], options)
	).trim();
	const pushRewrite =
		push &&
		(await git(root, ["config", "--null", "--list"], options))
			.split("\0")
			.some((entry) => {
				const index = entry.indexOf("\n");
				return (
					index !== -1 &&
					/^url\..*\.pushinsteadof$/i.test(entry.slice(0, index)) &&
					url.startsWith(entry.slice(index + 1))
				);
			});
	if (rewritten !== url || pushRewrite) {
		throw new Error(
			"Git rewrites the Site source URL. Remove the matching URL rewrite before retrying",
		);
	}

	const { env, config } = await remoteConfig(root, url, token, options);
	return {
		url,
		ref,
		branch,
		async run(args: string[]) {
			options.signal?.throwIfAborted();
			try {
				return await git(root, [...config, ...args], options, {
					sanitizeRemote: true,
					...(env ? { env } : {}),
				});
			} catch (error) {
				if (!push) options.signal?.throwIfAborted();
				throw sourceFailure(error, push, !!token);
			}
		},
	};
}

async function remoteConfig(
	root: string,
	url: string,
	token: string | undefined,
	options: GitOptions,
) {
	const host = resolveProjectHost(options);
	const env: Record<string, string> = {};
	const config = [
		"-c",
		"core.hooksPath=/dev/null",
		"-c",
		"core.fsmonitor=false",
		"-c",
		"core.askPass=",
		"-c",
		"credential.helper=",
		"-c",
		"http.extraHeader=",
		"-c",
		`http.${url}.extraHeader=`,
		"-c",
		"http.followRedirects=false",
		"-c",
		`http.${url}.followRedirects=false`,
		"-c",
		`http.${url}.sslVerify=true`,
	];
	if (token) {
		env["SITES_GIT_AUTHORIZATION"] = `Authorization: Bearer ${token}`;
		config.push(`--config-env=http.${url}.extraHeader=SITES_GIT_AUTHORIZATION`);
	} else if (
		host.hasWorkProxy() &&
		(await readGitConfig(
			root,
			["--get-urlmatch", "http.proxy", url],
			options,
		)) === "\0"
	) {
		// An empty Git setting would bypass Work's authenticated HTTPS proxy.
		config.push(`--config-env=http.${url}.proxy=HTTPS_PROXY`);
	}
	return { env: Object.keys(env).length > 0 ? env : undefined, config };
}

function sourceFailure(error: unknown, push: boolean, hasToken: boolean) {
	const stderr =
		error instanceof Error && "stderr" in error ? String(error.stderr) : "";
	// Git writes porcelain ref rejections to stdout.
	const stdout =
		error instanceof Error && "stdout" in error ? String(error.stdout) : "";
	if (push && /non-fast-forward|fetch first/i.test(`${stdout}\n${stderr}`)) {
		return new Error(
			"Site source was not pushed. Reconcile remote changes and retry with a clean commit",
		);
	}
	if (!push && /couldn't find remote ref/i.test(stderr)) {
		return new Error(
			"No committed source was found on the Site's source branch",
		);
	}
	if (push)
		return Object.assign(
			new Error(
				"Source push outcome is uncertain. Inspect remote state before another side effect",
			),
			{ code: "outcome_uncertain", topic: "version" },
		);
	const recovery = hasToken
		? "Retry to obtain fresh access, then check the Site's source access and network if it still fails"
		: "Use an environment with authenticated access to the Site's source proxy";
	return new Error(`Could not fetch Site source. ${recovery}`);
}

async function readGitConfig(
	root: string,
	args: string[],
	options: GitOptions,
) {
	try {
		return await git(root, ["config", "--null", ...args], options);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === 1)
			return "";
		throw error;
	}
}

function parseCredential(credential: unknown) {
	if (!isRecord(credential))
		throw new Error("Sites returned no source repository access");
	const {
		remote_url: remote,
		branch,
		auth_mode: auth,
		token,
		token_expires_at: expires,
	} = credential;
	if (typeof branch !== "string" || !branch || branch.startsWith("-")) {
		throw new Error("Sites returned an invalid source branch");
	}
	const url = typeof remote === "string" ? URL.parse(remote) : null;
	if (
		url?.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		url.href.includes("=")
	) {
		throw new Error("Sites did not return a credential-free HTTPS source URL");
	}
	if (
		expires != null &&
		(typeof expires !== "string" || !(Date.parse(expires) > Date.now()))
	) {
		throw new Error(
			"Site source access expired. Retry to request fresh access",
		);
	}
	if (auth === "work_proxy") return { url: url.href, branch };
	if (
		auth === "http_extra_header" &&
		typeof token === "string" &&
		/^[A-Za-z0-9._~+/=-]+$/.test(token)
	) {
		return { url: url.href, branch, token };
	}
	throw new Error("Sites returned unsupported source authentication");
}
