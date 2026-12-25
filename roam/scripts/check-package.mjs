import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { sep } from "node:path";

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
