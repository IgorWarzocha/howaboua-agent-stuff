import fs from "node:fs";
import module, { createRequire } from "node:module";
import path, { dirname, join } from "node:path";
import url, { pathToFileURL } from "node:url";
import { runtimePackage } from "./runtime-package.ts";

const manifest: typeof import("../../../package.json") = createRequire(
	import.meta.url,
)("../../../package.json");

export interface TsRuntime {
	api: typeof import("tsrs/async");
	ast: typeof import("tsrs/ast");
	fs: typeof import("tsrs/fs");
	typeRoots: string[];
	launcher: string;
	executable?: string;
}

const runtimeCache = new Map<string, Promise<TsRuntime>>();

async function resolveTsRuntime(
	agentDir: string,
	signal?: AbortSignal,
): Promise<TsRuntime> {
	const [compiler, node] = await Promise.all([
		runtimePackage(
			"tsrs",
			manifest.devDependencies.tsrs,
			agentDir,
			"TS",
			signal,
		),
		runtimePackage(
			"@types/node",
			manifest.devDependencies["@types/node"],
			agentDir,
			"TS",
			signal,
		),
	]);
	const compilerDir = dirname(compiler.manifest);
	const [api, ast, fsModule, getExePathModule]: [
		TsRuntime["api"],
		TsRuntime["ast"],
		TsRuntime["fs"],
		(
			| {
					default?: (modules: {
						fs: typeof fs;
						module: typeof module;
						path: typeof path;
						url: typeof url;
					}) => string;
			  }
			| undefined
		),
	] = await Promise.all([
		import(pathToFileURL(compiler.resolve("tsrs/async")).href),
		import(pathToFileURL(compiler.resolve("tsrs/ast")).href),
		import(pathToFileURL(compiler.resolve("tsrs/fs")).href),
		import(pathToFileURL(join(compilerDir, "lib", "getExePath.js")).href).catch(
			() => undefined,
		),
	]);
	let executable: string | undefined;
	try {
		const resolved = getExePathModule?.default?.({ fs, module, path, url });
		if (typeof resolved === "string" && resolved.length > 0)
			executable = resolved;
	} catch {
		// Fall back to Node launcher if native binary discovery fails.
	}
	return {
		api,
		ast,
		fs: fsModule,
		typeRoots: [dirname(dirname(node.resolve("@types/node/package.json")))],
		launcher: join(compilerDir, "bin", "tsrs"),
		...(executable ? { executable } : {}),
	};
}

export async function loadTsRuntime(
	agentDir: string,
	signal?: AbortSignal,
): Promise<TsRuntime> {
	signal?.throwIfAborted();
	const cached = runtimeCache.get(agentDir);
	if (cached) return cached;
	const pending = resolveTsRuntime(agentDir, signal).catch((error) => {
		if (runtimeCache.get(agentDir) === pending) runtimeCache.delete(agentDir);
		throw error;
	});
	runtimeCache.set(agentDir, pending);
	return pending;
}
