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

// Deliberately a subset, not an evaluator. Reject syntax that can change
// argument boundaries or turn non-commands (e.g. heredoc text) into commands.
function commands(cmd: string) {
	const groups = [{ words: [] as string[], pipeline: false }];
	let word = "";
	let started = false;
	let quote = "";
	function finishWord() {
		if (started) groups.at(-1)!.words.push(word);
		word = "";
		started = false;
	}
	for (let i = 0; i < cmd.length; i++) {
		const c = cmd[i]!;
		if (c === "\\" && quote !== "'") {
			const escaped = cmd[++i];
			if (!escaped) return [];
			if (escaped === "\n") continue;
			if (quote && !/["\\$\x60]/.test(escaped)) word += "\\";
			word += escaped;
		} else if (quote !== "'" && /[$\x60]/.test(c)) return [];
		else if (c === quote) quote = "";
		else if (quote) word += c;
		else if (c === "'" || c === '"') quote = c;
		else if ((c === "#" && !started) || "<>()*?{}[]~".includes(c)) return [];
		else if (/[ \t\n;|&]/.test(c)) {
			finishWord();
			const group = groups.at(-1)!;
			if (c === "&" && cmd[++i] !== "&") return [];
			if (c === "|") {
				if (cmd[i + 1] === "|") return [];
				group.pipeline = true;
			}
			if (group.words.length && ";|&\n".includes(c))
				groups.push({ words: [], pipeline: c === "|" });
			continue;
		} else word += c;
		started = true;
	}
	if (quote) return [];
	finishWord();
	return groups.filter((group) => group.words.length);
}

function literal(word: string) {
	return word !== "" && !/[$\x60*?{}[\]~]/.test(word);
}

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
				/^-[inHhlwvcFsSuU]+$/.test(word) ||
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
		case "cat":
			return word === "-n";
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

// An unknown flag might consume a pattern, ignore file or another non-path.
// Never promote an ambiguous operand to project instructions.
function operands(name: string, words: string[], git: boolean) {
	const search = name === "rg" || name === "grep";
	let contentSearch = search;
	let pattern = search || name === "sed" || name === "fd";
	let options = true;
	const paths: string[] = [];
	for (let i = 0; i < words.length; i++) {
		const word = words[i]!;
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
			if (isFlag(name, word, git) || (search && /^-[ABCm]\d+$/.test(word)))
				continue;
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
		else if (word !== "-" && literal(word)) paths.push(word);
	}
	if (!pattern) return { paths, contentSearch };
}

// Join lexically: each host confirms existence on its own machine.
function resolve(dir: string, path: string) {
	return /^(?:\/|[a-z]:[\\/])/i.test(path) ? path : dir + "/" + path;
}

export function shellDiscovery(cmd: string, base: string) {
	const targets = new Set<string>();
	let cwd = base;
	let searchBase: string | undefined;
	const groups = commands(cmd);
	let outputSourceCount = 0;
	for (const { words, pipeline } of groups) {
		let name = words.shift()?.split("/").at(-1);
		if (!name) continue;
		if (name === "cd") {
			if (pipeline) continue;
			if (words[0] === "--") words.shift();
			if (
				words.length !== 1 ||
				!words[0] ||
				!literal(words[0]) ||
				words[0].startsWith("-")
			)
				break;
			cwd = resolve(cwd, words[0]);
			targets.add(cwd);
			continue;
		}
		outputSourceCount++;
		let dir = cwd;
		const git = name === "git";
		if (git) {
			while (words[0] === "-C" && words[1] && literal(words[1])) {
				dir = resolve(dir, words[1]);
				words.splice(0, 2);
			}
			name = words.shift();
			if (name !== "grep" && name !== "ls-files") continue;
		} else if (!discovery.has(name)) continue;
		const found = operands(name, words, git);
		if (!found) continue;
		if (!found.paths.length || dir !== cwd) targets.add(dir);
		for (const path of found.paths) targets.add(resolve(dir, path));
		// A host that inspects search results needs an unambiguous output source.
		if (found.contentSearch && !pipeline) searchBase = dir;
	}
	return {
		targets,
		searchBase: outputSourceCount === 1 ? searchBase : undefined,
	};
}
