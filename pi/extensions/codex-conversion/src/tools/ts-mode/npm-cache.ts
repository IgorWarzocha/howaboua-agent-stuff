import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { acquireDirectoryLock } from "./directory-lock.ts";

export const runImportCommand = promisify(execFile);

const verifiedNpmInstalls = new Map<string, string>();
let cachedWindowsNpmCli: string | undefined;

async function resolveWindowsNpmCli({
	execPath,
	env,
}: Pick<NodeJS.Process, "execPath" | "env">): Promise<string> {
	if (cachedWindowsNpmCli) return cachedWindowsNpmCli;
	const fromNpm = env["npm_execpath"];
	const candidates =
		fromNpm &&
		isAbsolute(fromNpm) &&
		basename(fromNpm).toLowerCase() === "npm-cli.js"
			? [fromNpm]
			: [];
	// Official npm.cmd installs place the JS entry point beside the shim.
	// Run that entry point directly: execFile cannot launch a batch file.
	for (const entry of [
		dirname(execPath),
		...(env["PATH"] ?? "").split(delimiter),
	]) {
		const directory = entry.replace(/^"(.*)"$/, "$1");
		if (isAbsolute(directory))
			candidates.push(
				join(directory, "node_modules", "npm", "bin", "npm-cli.js"),
			);
	}
	for (const candidate of new Set(candidates)) {
		const info = await stat(candidate).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
		});
		if (info?.isFile()) {
			cachedWindowsNpmCli = candidate;
			return candidate;
		}
	}
	throw new Error(
		"npm not found. Install npm with Node.js or add its directory to PATH, then retry.",
	);
}

function parseExactNpmImport(specifier: string): {
	name: string;
	version: string;
	subpath: string;
} {
	const match =
		/^npm:((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(\/[^\s?#]*)?$/.exec(
			specifier,
		);
	if (!match) throw new Error(`Use an exact-version npm import: ${specifier}`);
	return { name: match[1]!, version: match[2]!, subpath: match[3] ?? "" };
}

async function isAlreadyInstalled(
	cwd: string,
	name: string,
	version: string,
	identity: string,
): Promise<boolean> {
	const manifest = join(cwd, "node_modules", name, "package.json");
	const completed = join(cwd, ".installed");
	try {
		const [manifestText, marker] = await Promise.all([
			readFile(manifest, "utf8"),
			readFile(completed, "utf8"),
		]);
		if (marker !== identity) return false;
		const value: unknown = JSON.parse(manifestText);
		return (
			!!value &&
			typeof value === "object" &&
			"version" in value &&
			value.version === version
		);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT")
			return false;
		throw error;
	}
}

/** Approval belongs to the existing user/agent import contract, not an invented install-time prompt. */
export async function cacheExactNpmImport(
	specifier: string,
	cacheDir: string,
	signal?: AbortSignal,
	includeOptional = false,
): Promise<{ cwd: string; bare: string }> {
	signal?.throwIfAborted();
	const { name, version, subpath } = parseExactNpmImport(specifier);
	const identity = `${name}@${version}`;
	const cacheKey = `${cacheDir}\0${identity}`;
	const cachedCwd = verifiedNpmInstalls.get(cacheKey);
	if (cachedCwd) return { cwd: cachedCwd, bare: `${name}${subpath}` };

	const cwd = join(
		cacheDir,
		createHash("sha256").update(identity).digest("hex"),
	);
	// Exact-version installs are immutable once .installed is written; lock-free fast path.
	if (await isAlreadyInstalled(cwd, name, version, identity)) {
		verifiedNpmInstalls.set(cacheKey, cwd);
		return { cwd, bare: `${name}${subpath}` };
	}

	await mkdir(cwd, { recursive: true, mode: 0o700 });
	const lock = await acquireDirectoryLock(`${cwd}.lock`, {
		waitMs: 180_000,
		staleMs: 60_000,
		pollMs: 100,
		signal,
	});
	try {
		const installed = await isAlreadyInstalled(cwd, name, version, identity);
		if (!installed) {
			const manifest = join(cwd, "node_modules", name, "package.json");
			const completed = join(cwd, ".installed");
			await writeFile(
				join(cwd, "package.json"),
				JSON.stringify({
					private: true,
					type: "module",
					dependencies: { [name]: version },
				}),
				{ mode: 0o600 },
			);
			const npmCli =
				process.platform === "win32"
					? await resolveWindowsNpmCli(process)
					: undefined;
			try {
				await runImportCommand(
					npmCli ? process.execPath : "npm",
					[
						...(npmCli ? [npmCli] : []),
						"install",
						"--ignore-scripts",
						...(includeOptional ? ["--include=optional"] : []),
						"--no-audit",
						"--no-fund",
						"--save-exact",
					],
					{ cwd, timeout: 120_000, maxBuffer: 1024 * 1024, signal },
				);
			} catch (error) {
				signal?.throwIfAborted();
				throw new Error(
					`Could not install ${identity} without lifecycle scripts. Check registry access. Packages needing install scripts are unavailable.`,
					{ cause: error },
				);
			}
			const value: unknown = JSON.parse(await readFile(manifest, "utf8"));
			if (
				!value ||
				typeof value !== "object" ||
				!("version" in value) ||
				value.version !== version
			)
				throw new Error(`Installed version does not match ${identity}`);
			await writeFile(completed, identity, { mode: 0o600 });
		}
		verifiedNpmInstalls.set(cacheKey, cwd);
		return { cwd, bare: `${name}${subpath}` };
	} finally {
		await lock.release();
	}
}
