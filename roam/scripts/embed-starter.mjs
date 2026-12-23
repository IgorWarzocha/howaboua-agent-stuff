import { execFileSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { sep } from "node:path";

// A plugin's worker can't read files beside its bundle. Pack the starter files
// and the setup guide as text, from the Markdown people edit.
const files = Object.fromEntries(
	globSync("starter/**/*.{md,txt}")
		.map((path) => path.split(sep).join("/"))
		.sort()
		.map((path) => [
			// Git ignores folders called vault, and npm drops dot folders.
			path
				.replace(/^starter\//, "")
				.replace(/^skills\//, ".pi/skills/")
				.replace(/^home-vault\//, "vault/"),
			readFileSync(path, "utf8"),
		]),
);
if (!Object.keys(files).length) throw new Error("No starter files here");
writeFileSync(
	"shared/starter.ts",
	"export const STARTER: Readonly<Record<string, string>> = " +
		JSON.stringify(files, null, "\t").replace(/"\n\}$/, '",\n}') +
		";\nexport const GUIDE =\n\t" +
		JSON.stringify(readFileSync("setup/guide.md", "utf8")) +
		";\n",
);
execFileSync("oxfmt", ["--write", "shared/starter.ts"]);
