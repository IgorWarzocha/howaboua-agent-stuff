import { execFileSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function javascript(path) {
	return path.replace(/(?<!\.d)\.ts$/, ".js");
}

function exportTargets(value) {
	if (typeof value === "string") return javascript(value);
	return Object.fromEntries(
		Object.entries(value).map(([key, target]) => [key, exportTargets(target)]),
	);
}

function emitModules(source, work, { noCheck = false } = {}) {
	// Generated aggregates have no project. Emit their one entry without
	// compiling linked dependency sources under the aggregate's rootDir.
	const project = existsSync(join(source, "tsconfig.json"))
		? ["-p", "tsconfig.json", ...(noCheck ? ["--noCheck"] : [])]
		: [
				"--ignoreConfig",
				"--module",
				"NodeNext",
				"--target",
				"ESNext",
				"--noResolve",
				"--noCheck",
				"index.ts",
			];
	execFileSync(
		"bun",
		[
			"run",
			"tsc",
			...project,
			"--noEmit",
			"false",
			"--declaration",
			"--rewriteRelativeImportExtensions",
			"--rootDir",
			".",
			"--outDir",
			work,
		],
		{ cwd: source, stdio: "inherit" },
	);
}

function minify(output, work, modules, bins) {
	const minified = join(work, "minified");
	execFileSync(
		"bun",
		[
			"build",
			"--no-bundle",
			"--minify",
			"--target=node",
			"--root",
			output,
			"--outdir",
			minified,
			...modules,
		],
		{ cwd: output, stdio: ["ignore", "ignore", "inherit"] },
	);
	for (const path of modules) {
		const target = join(output, path);
		const result = join(minified, path);
		if (!bins.includes(target)) {
			copyFileSync(result, target);
			continue;
		}
		// Bun drops executable headers, including Browser's managed-worker marker.
		const header = readFileSync(target, "utf8").match(
			/^#![^\n]*\n(?:\/\/[^\n]*\n)*/,
		)?.[0];
		if (!header) throw new Error("Missing executable header: " + target);
		writeFileSync(target, header + readFileSync(result, "utf8"));
		chmodSync(target, 0o755);
	}
}

function stageFiles(source, output, work, compile) {
	const [pack] = JSON.parse(
		execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], {
			cwd: source,
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
		}),
	);
	const modules = [];
	for (const { path } of pack.files) {
		if (
			path === "package.json" ||
			path === "tsconfig.json" ||
			path.endsWith("AGENTS.md")
		)
			continue;
		const asset = path.startsWith("examples/") || path.startsWith("vendor/");
		const js = asset ? path : javascript(path);
		if (js !== path && !compile) continue;
		const target = join(output, js);
		mkdirSync(dirname(target), { recursive: true });
		if (compile && !asset && /\.m?js$/.test(js)) {
			const declaration = js.replace(/\.(m?)js$/, ".d.$1ts");
			if (js !== path || existsSync(join(work, declaration))) {
				copyFileSync(join(work, declaration), join(output, declaration));
			}
		}
		copyFileSync(join(js === path ? source : work, js), target);
		if (!asset && js.endsWith(".js")) modules.push(js);
	}
	return modules;
}

function stage(source, output, work, options) {
	const pkg = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
	// Browser already emits the lazy Pi entry alongside its public API.
	if (pkg.name === "@howaboua/pi-browser")
		pkg.pi.extensions = ["./dist/extension.js"];
	const compile = pkg.pi.extensions.some((entry) => entry.endsWith(".ts"));
	if (compile) emitModules(source, work, options);
	const modules = stageFiles(source, output, work, compile);
	minify(
		output,
		work,
		modules,
		Object.values(pkg.bin ?? {}).map((bin) => resolve(output, bin)),
	);
	pkg.pi.extensions = pkg.pi.extensions.map(javascript);
	if (pkg.main) pkg.main = javascript(pkg.main);
	if (pkg.exports) pkg.exports = exportTargets(pkg.exports);
	for (const entry of pkg.pi.extensions) {
		if (!existsSync(join(output, entry)))
			throw new Error("Missing Pi extension: " + entry);
	}
	delete pkg.files;
	// Source build hooks must not rerun on the staged tree. Installed commands
	// (notably Pet authoring and Observatory start) still belong to the user.
	delete pkg.scripts?.prepare;
	delete pkg.scripts?.prepack;
	delete pkg.scripts?.prepublishOnly;
	writeFileSync(
		join(output, "package.json"),
		JSON.stringify(pkg, null, 2) + "\n",
	);
}

// Call after package-specific builds have prepared dist and native assets.
export async function buildPiExtension(sourceDir, outputDir, options = {}) {
	const output = resolve(outputDir);
	mkdirSync(output, { recursive: true });
	if (readdirSync(output).length)
		throw new Error("Expected empty output directory: " + output);
	const work = mkdtempSync(join(tmpdir(), "pi-extension-"));
	try {
		stage(resolve(sourceDir), output, work, options);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}
