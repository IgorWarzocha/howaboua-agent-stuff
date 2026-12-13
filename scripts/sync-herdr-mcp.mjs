// Keep both sparse checkouts self-contained. Copy only Git-tracked sources,
// never local tokens, runtime databases, installs or service overrides.
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "mcp/herdr";
const bundle = "apps/agent-bridge/herdr/mcp";
const write = process.argv[2] === "--write";
if (process.argv.length !== (write ? 3 : 2))
	throw new Error("Usage: node scripts/sync-herdr-mcp.mjs [--write]");

function tracked(dir) {
	const files = execFileSync("git", ["ls-files", "-z", "--", dir], {
		cwd: root,
		encoding: "utf8",
	});
	return files
		.split("\0")
		.filter(Boolean)
		.map((path) => path.slice(dir.length + 1));
}

const files = new Set(tracked(source));
if (!files.has("src/server.mjs"))
	throw new Error("Missing standalone Herdr MCP checkout");
const stale = [];
for (const name of new Set([...files, ...tracked(bundle)])) {
	const from = join(root, source, name);
	const to = join(root, bundle, name);
	if (existsSync(to) && !lstatSync(to).isFile())
		throw new Error("Not a regular file: " + to);
	if (!files.has(name)) {
		if (existsSync(to)) {
			stale.push(name);
			if (write) unlinkSync(to);
		}
		continue;
	}
	const stat = lstatSync(from);
	if (!stat.isFile()) throw new Error("Not a regular file: " + from);
	if (
		existsSync(to) &&
		readFileSync(from).equals(readFileSync(to)) &&
		(stat.mode & 0o111) === (lstatSync(to).mode & 0o111)
	)
		continue;
	stale.push(name);
	if (write) {
		mkdirSync(dirname(to), { recursive: true });
		copyFileSync(from, to);
		chmodSync(to, stat.mode & 0o755);
	}
}
if (stale.length && !write) {
	console.error(
		"Run bun run herdr:sync to update the Agent Bridge copy:",
		stale,
	);
	process.exitCode = 1;
}
