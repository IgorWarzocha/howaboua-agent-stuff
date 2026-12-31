import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { sep } from "node:path";
import { pageImports } from "./page-imports.mjs";

// The SDK checks the source tree. Verify npm includes every runtime file too,
// especially generated shared modules that Git ignores.
const [packed] = JSON.parse(
	execFileSync("npm", ["pack", "--ignore-scripts", "--dry-run", "--json"], {
		encoding: "utf8",
	}),
);
const plugin = JSON.parse(readFileSync("plugin.json", "utf8"));
if (plugin.version !== packed.version)
	throw new Error("plugin.json and package.json versions differ");
const pageOnly = pageImports(process.cwd());
if (pageOnly.length)
	throw new Error(
		"page-only import in a server or worker facet:\n" + pageOnly.join("\n"),
	);
const files = new Set(packed.files.map(({ path }) => path));
const sources = globSync(
	["**/*.{ts,tsx,css}", "shared/**/*.{js,json,txt}", "**/LICENSE"],
	{
		exclude: ["node_modules/**"],
	},
);
for (const path of ["plugin.json", "README.md", "CHANGELOG.md", ...sources]) {
	if (!files.has(path.split(sep).join("/")))
		throw new Error(packed.id + " missing " + path);
}
console.log(packed.id + ": " + files.size + " files");
