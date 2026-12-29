import { shellCommands, type Word } from "./shell-words.ts";

export type SearchOutput = {
	base: string;
	listing: boolean;
	prefix: string | undefined;
};

const discovery = new Set([
	"cat",
	"ls",
	"find",
	"tree",
	"du",
	"head",
	"tail",
	"nl",
	"stat",
	"wc",
	"file",
	"sed",
	"rg",
	"grep",
	"fd",
]);

const contextOptions = new Set([
	"-A",
	"-B",
	"-C",
	"--after-context",
	"--before-context",
	"--context",
	"-m",
	"--max-count",
]);
const rgOptions = new Set([
	"-M",
	"--max-columns",
	"-g",
	"--glob",
	"--iglob",
	"-t",
	"-T",
	"--type",
	"--type-not",
	"-d",
	"--max-depth",
	"--sort",
	"--sortr",
	"--color",
	"--ignore-file",
	"-j",
	"--threads",
	"--max-filesize",
]);

function isFlag(name: string, word: string, git: boolean) {
	if (
		(name === "grep" || name === "ls") &&
		/^--color(?:=(?:never|always|auto))?$/.test(word)
	)
		return true;
	switch (name) {
		case "rg":
			return (
				/^-[inHhlwvcFsSuU0]+$/.test(word) ||
				/^-[gtT]./.test(word) ||
				/^-M[0-9]+$/.test(word) ||
				[
					"--smart-case",
					"--ignore-case",
					"--fixed-strings",
					"--word-regexp",
					"--hidden",
					"--no-ignore",
					"--line-number",
					"--files-with-matches",
				].includes(word)
			);
		case "grep":
			return (
				/^-[rRinHhlwvcFsEoqI]+$/.test(word) ||
				(git && (word === "--cached" || word === "--untracked"))
			);
		case "wc":
			return /^-[clLmw]+$/.test(word);
		case "head":
		case "tail":
			return /^-(?:[nc])?\d+$/.test(word);
		case "ls":
			return /^-[alhAtrRFd1S]+$/.test(word);
		case "ls-files":
			return ["-z", "--cached", "--others", "--exclude-standard"].includes(
				word,
			);
		case "sed":
			return /^-[nEr]+$/.test(word);
		case "cat":
			return /^-[nAbs]+$/.test(word);
		case "nl":
			return /^-[bhfnsvw][^/]+$/.test(word);
		default:
			return false;
	}
}

function takesValue(name: string, option: string) {
	if (name === "head" || name === "tail")
		return option === "-n" || option === "-c";
	if (name === "rg" && rgOptions.has(option)) return true;
	return (name === "grep" || name === "rg") && contextOptions.has(option);
}

// The folder in front of an expansion is still a path the agent wrote.
function writtenPath({ text, literal }: Word) {
	return literal ? text : text.slice(0, text.lastIndexOf("/") + 1);
}

// An unknown flag might consume a pattern, ignore file or another non-path.
// Never promote an ambiguous operand to project instructions.
function operands(name: string, words: Word[], git: boolean) {
	const search = name === "rg" || name === "grep";
	let contentSearch = search;
	let listing = false;
	let filenames = git;
	let recursive = name === "rg";
	let noFilename = false;
	let pattern = search || name === "sed" || name === "fd";
	let options = true;
	const paths: string[] = [];
	for (let i = 0; i < words.length; i++) {
		const word = words[i]!.text;
		if (
			name === "find" &&
			(word.startsWith("-") || word === "!" || word === "(")
		)
			break;
		if (options && word === "--") {
			options = false;
			continue;
		}
		if (options && word.startsWith("-") && word !== "-") {
			if (name === "rg" && word === "--files") {
				pattern = false;
				contentSearch = false;
				continue;
			}
			if (isFlag(name, word, git) || (search && /^-[ABCm]\d+$/.test(word))) {
				if (search && word === "--files-with-matches") listing = true;
				if (search && /^-[a-zA-Z0]+$/.test(word) && !/^-[gtT]/.test(word)) {
					listing ||= word.includes("l");
					filenames ||= word.includes("H");
					noFilename ||= word.includes("h");
					recursive ||= /[rR]/.test(word);
				}
				continue;
			}
			const option = word.startsWith("--") ? word.split("=", 1)[0]! : word;
			if (
				(search || name === "sed") &&
				[
					"-e",
					name === "sed" ? "--expression" : "--regexp",
					"-f",
					"--file",
				].includes(option)
			)
				pattern = false;
			else if (!takesValue(name, option)) return;
			if (option === word && ++i === words.length) return;
			continue;
		}
		if (pattern) pattern = false;
		else {
			if (!listing && (!words[i]!.literal || word === "-"))
				contentSearch = false;
			const path = writtenPath(words[i]!);
			if (path && path !== "-") paths.push(path);
		}
	}
	if (pattern) return;
	// A single operand might be a file (no filename printed) or a tree.
	// Only a tree can have results below that operand.
	const prefix =
		!listing && !filenames && paths.length === 1 ? paths[0] : undefined;
	const infer =
		contentSearch &&
		(listing || (!noFilename && (filenames || recursive || paths.length > 1)));
	return { paths, infer, listing, prefix };
}

// Only accept filters that preserve the start of each result line.
function lineFilter(name: string, words: Word[]) {
	if (!words.every((word) => word.literal)) return false;
	const args = words.map((word) => word.text);
	if (name === "head" || name === "tail")
		return !args.length || /^-(?:n ?)?\d+$/.test(args.join(" "));
	if (name === "sort" || name === "uniq")
		return args.every((arg) => /^-[urfn]+$/.test(arg));
	if (name === "grep" || name === "rg")
		return (
			args.length > 0 &&
			!args.at(-1)!.startsWith("-") &&
			args.slice(0, -1).every((arg) => /^-[ivFw]+$/.test(arg))
		);
	return false;
}

const shellKeywords = new Set([
	"do",
	"then",
	"else",
	"elif",
	"if",
	"while",
	"until",
	"!",
	"time",
]);

function dropPrefixes(words: Word[]) {
	while (
		words[0] &&
		(shellKeywords.has(words[0].text) || /^\w+=/.test(words[0].text))
	)
		words.shift();
}

// Join lexically: each host confirms existence on its own machine. After a
// cd nobody can read, only absolute paths are known.
export function resolveWritten(dir: string | undefined, path: string) {
	if (/^(?:\/|[a-z]:[\\/])/i.test(path)) return path;
	return dir === undefined ? undefined : dir + "/" + path;
}

export function shellDiscovery(cmd: string, base: string) {
	const targets = new Set<string>();
	// One folder per open subshell: leaving it restores the folder outside.
	const folders: (string | undefined)[] = [base];
	let search: SearchOutput | undefined;
	let outputSourceCount = 0;
	function add(path: string | undefined) {
		if (path !== undefined) targets.add(path);
	}
	const { commands, redirectedInput } = shellCommands(cmd);
	for (const { words, pipeline, piped, depth, restoreDepth } of commands) {
		folders.length = Math.min(folders.length, (restoreDepth ?? depth) + 1);
		while (folders.length <= depth) folders.push(folders.at(-1));
		const cwd = folders[depth];
		dropPrefixes(words);
		let name = words.shift()?.text.split("/").at(-1);
		if (!name) continue;
		if (name === "cd") {
			if (pipeline) continue;
			if (words[0]?.text === "--") words.shift();
			const [folder] = words;
			const known =
				words.length === 1 &&
				folder?.literal &&
				folder.text &&
				!folder.text.startsWith("-");
			folders[depth] = known ? resolveWritten(cwd, folder.text) : undefined;
			add(folders[depth]);
			continue;
		}
		if (piped && search) {
			if (lineFilter(name, words)) continue;
			if (
				name === "cut" &&
				!search.listing &&
				/^-d ?: -f ?1$/.test(words.map((word) => word.text).join(" ")) &&
				words.every((word) => word.literal)
			) {
				search.listing = true;
				continue;
			}
		}
		outputSourceCount++;
		let dir = cwd;
		const git = name === "git";
		if (git) {
			while (words[0]?.text === "-C" && words[1]) {
				dir = words[1].literal ? resolveWritten(dir, words[1].text) : undefined;
				words.splice(0, 2);
			}
			if (dir !== cwd) add(dir);
			name = words.shift()?.text;
			if (name !== "grep" && name !== "ls-files") continue;
		} else if (!discovery.has(name)) continue;
		const found = operands(name, words, git);
		if (!found) continue;
		if (!found.paths.length) add(dir);
		for (const path of found.paths) add(resolveWritten(dir, path));
		// A host that inspects search results needs an unambiguous output source.
		if (found.infer && !piped && dir) {
			search = { base: dir, listing: found.listing, prefix: found.prefix };
		}
	}
	return {
		targets,
		search: !redirectedInput && outputSourceCount === 1 ? search : undefined,
	};
}
