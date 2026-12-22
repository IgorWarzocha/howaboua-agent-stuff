import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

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

// Only literal arguments of read-oriented commands. Never infer commands from
// JavaScript, output, interpolations, comments or here-document bodies.
function commands(cmd: string) {
	const groups = [{ words: [] as string[], pipeline: false }];
	let word = "";
	let quote = "";
	for (let i = 0; i < cmd.length; i++) {
		const c = cmd[i]!;
		if (c === "\\" && quote !== "'") {
			if (++i === cmd.length) return [];
			word += cmd[i];
		} else if (c === quote) quote = "";
		else if (quote) word += c;
		else if (c === "'" || c === '"') quote = c;
		else if ((c === "#" && !word) || "<>()".includes(c)) return [];
		else if (/\s|[;|&]/.test(c)) {
			const group = groups.at(-1)!;
			if (word) group.words.push(word);
			word = "";
			if (c === "&") {
				if (cmd[++i] !== "&") return [];
			}
			if (c === "|") {
				if (cmd[i + 1] === "|") return [];
				group.pipeline = true;
			}
			if (";|&\n".includes(c)) groups.push({ words: [], pipeline: c === "|" });
		} else word += c;
	}
	if (quote) return [];
	if (word) groups.at(-1)!.words.push(word);
	return groups;
}

function literal(word: string) {
	return word && !/[$\x60*?{}[\]~]/.test(word);
}

// Unknown options may take a pattern, exclusion or other non-path value.
// Stop rather than promoting an ambiguous operand to project instructions.
function operands(name: string, words: string[]) {
	const search = name === "rg" || name === "grep";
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
		if (options && word.startsWith("-")) {
			if (name === "rg" && word === "--files") pattern = false;
			else if (
				(search || name === "sed") &&
				["-e", "--regexp", "-f", "--file"].includes(word)
			) {
				pattern = false;
				i++;
			} else if (
				search &&
				[
					"-A",
					"-B",
					"-C",
					"--after-context",
					"--before-context",
					"--context",
					"-m",
					"--max-count",
				].includes(word)
			)
				i++;
			else if (
				name === "rg" &&
				[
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
				].includes(word)
			)
				i++;
			else if (
				(name === "head" || name === "tail") &&
				["-n", "-c"].includes(word)
			)
				i++;
			else if (
				search &&
				(/^-[inHhlwvcFs]+$/.test(word) || /^-[ABCm]\d+$/.test(word))
			)
				continue;
			else if (
				name === "rg" &&
				[
					"--hidden",
					"--no-ignore",
					"--line-number",
					"--files-with-matches",
				].includes(word)
			)
				continue;
			else if (name === "grep" && /^-[rRinHhlwvcFsE]+$/.test(word)) continue;
			else if (name === "wc" && /^-[clLmw]+$/.test(word)) continue;
			else if (
				(name === "head" || name === "tail") &&
				/^-(?:[nc])?\d+$/.test(word)
			)
				continue;
			else if (name === "ls" && /^-[alhAtrRFd1]+$/.test(word)) continue;
			else if ((name === "sed" || name === "cat") && word === "-n") continue;
			else return [];
			continue;
		}
		if (pattern) {
			pattern = false;
			continue;
		}
		if (literal(word)) paths.push(word);
	}
	return paths;
}

export function commandTargets(cmd: string, base: string) {
	const paths = new Set<string>();
	let cwd = base;
	const resolve = (dir: string, path: string) =>
		/^(?:\/|[a-z]:[\\/])/i.test(path) ? path : dir + "/" + path;
	for (const { words, pipeline } of commands(cmd)) {
		let name = words.shift()?.split("/").at(-1);
		if (!name) continue;
		if (name === "cd") {
			if (pipeline) continue;
			if (words[0] === "--") words.shift();
			if (!words[0] || !literal(words[0])) break;
			cwd = resolve(cwd, words[0]);
			paths.add(cwd);
			continue;
		}
		let dir = cwd;
		if (name === "git") {
			while (words[0] === "-C" && words[1] && literal(words[1])) {
				dir = resolve(dir, words[1]);
				words.splice(0, 2);
			}
			name = words.shift();
			if (name !== "grep" && name !== "ls-files") continue;
			paths.add(dir);
		} else if (!discovery.has(name)) continue;
		for (const operand of operands(name, words))
			paths.add(resolve(dir, operand));
	}
	return paths;
}

export function shellTargets(
	details: JsonValue | undefined,
	env: ExecutionEnv,
) {
	const paths = new Set<string>();
	if (
		!details ||
		typeof details !== "object" ||
		Array.isArray(details) ||
		!Array.isArray(details["calls"])
	)
		return paths;
	for (const call of details["calls"]) {
		if (
			!call ||
			typeof call !== "object" ||
			Array.isArray(call) ||
			call["name"] !== "exec_command" ||
			call["failed"] !== false ||
			call["exitCode"] !== 0 ||
			call["envId"] !== env.id ||
			call["cwd"] !== env.cwd ||
			typeof call["cmd"] !== "string"
		)
			continue;
		const base =
			typeof call["workdir"] === "string" && call["workdir"]
				? call["workdir"]
				: env.cwd;
		if (base !== env.cwd) paths.add(base);
		for (const path of commandTargets(call["cmd"], base)) paths.add(path);
	}
	return paths;
}
