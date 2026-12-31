import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// Lists hand-made UI where Roam has its own. Advice, not a gate: some of it is justified.
// bun run look <plugin> [--all]   Default: lines not on origin/dev yet.
const CSS = [
	[/font-size:/, "own text size: use font: var(--semantic-typography-ui-*)"],
	[/font-weight:\s*\d/, "own weight: use var(--semantic-font-weight-*)"],
	[/font-family:/, "own typeface"],
	[/typography-heading/, "heading style: rows use RowHeading"],
	[/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i, "own colour: use a semantic token"],
];
const TSX = [
	[/<(?:Heading|h[1-6])\b/, "own heading: RowHeading, or none"],
	[/<button\b/, "own button: ActionRow, Button or IconButton"],
	[
		/<(?:input|select|textarea)\b/,
		"own field: InputRow, PickRow, CheckRow, SearchField",
	],
	[
		/<Modal\b|role="dialog"/,
		"own dialog: edit in place, RowSheet or ConfirmPopover",
	],
	[/RefreshIcon/, "refresh button: watch the data instead"],
	[/replaces: true/, "replaces part of Roam: add to a registry instead"],
	[/style=\{\{/, "inline style"],
];

const args = process.argv.slice(2);
const plugin = args.find((arg) => !arg.startsWith("--"));
const folder = "plugins/" + plugin;
if (!plugin || !existsSync(folder)) {
	console.error("Usage: bun run look <plugin> [--all]");
	process.exit(1);
}
const git = (...rest) =>
	execFileSync("git", rest, { encoding: "utf8", maxBuffer: 1e8 });
const isUi = (path) =>
	/\.(?:css|tsx)$/.test(path) && !path.startsWith(folder + "/shared/");

const lines = [];
const whole = (path) => {
	for (const [i, text] of readFileSync(path, "utf8").split("\n").entries())
		lines.push({ path, line: i + 1, text });
};
if (args.includes("--all")) {
	for (const path of git("ls-files", folder).split("\n"))
		if (isUi(path) && existsSync(path)) whole(path);
} else {
	let path = "";
	let line = 0;
	const diff = git(
		"diff",
		"-U0",
		"--relative",
		"--no-ext-diff",
		"--no-color",
		"--src-prefix=a/",
		"--dst-prefix=b/",
		"origin/dev",
		"--",
		folder,
	);
	for (const text of diff.split("\n")) {
		if (text.startsWith("+++ ")) path = text.slice(6);
		else if (text.startsWith("@@")) line = Number(/\+(\d+)/.exec(text)[1]);
		else if (text.startsWith("+")) {
			if (isUi(path)) lines.push({ path, line, text: text.slice(1) });
			line++;
		}
	}
}
for (const path of git(
	"ls-files",
	"--others",
	"--exclude-standard",
	folder,
).split("\n"))
	if (isUi(path)) whole(path);

let count = 0;
for (const { path, line, text } of lines)
	for (const [pattern, advice] of path.endsWith(".css") ? CSS : TSX)
		if (pattern.test(text)) {
			count++;
			console.log(path + ":" + line + "  " + advice + "\n    " + text.trim());
		}
console.log(count + " to look at in " + lines.length + " lines");
