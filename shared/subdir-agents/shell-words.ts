// A word the shell would expand keeps only the text before its first expansion.
export type Word = { text: string; literal: boolean };
type Command = {
	words: Word[];
	pipeline: boolean;
	/** Reads the output of the command before it. */
	piped: boolean;
	depth: number;
	/** Outermost parent reached since the previous command, even between siblings. */
	restoreDepth?: number;
};

// Index of the closing delimiter, so an expansion is skipped and never read.
function skipExpansion(
	cmd: string,
	start: number,
	open: string,
	close: string,
) {
	let depth = 0;
	let quote = "";
	for (let i = start; i < cmd.length; i++) {
		const c = cmd[i]!;
		if (c === "\\" && quote !== "'") i++;
		else if (quote) {
			if (c === quote) quote = "";
		} else if (c === close && --depth <= 0) return i;
		else if (c === open) depth++;
		else if (c === "'" || c === '"') quote = c;
	}
	return cmd.length;
}

function skipHeredocs(cmd: string, newline: number, delimiters: string[]) {
	let end = newline;
	for (const delimiter of delimiters.splice(0)) {
		while (end < cmd.length) {
			const next = cmd.indexOf("\n", end + 1);
			const line = cmd.slice(end + 1, next < 0 ? cmd.length : next);
			end = next < 0 ? cmd.length : next;
			if (line.trim() === delimiter) break;
		}
	}
	return end;
}

// Deliberately a subset, not an evaluator. An expansion hides its own word;
// the literal paths beside it still count.
export function shellCommands(cmd: string) {
	const groups: Command[] = [
		{ words: [], pipeline: false, piped: false, depth: 0 },
	];
	const heredocs: string[] = [];
	let redirectedInput = false;
	let word = "";
	let started = false;
	let literal = true;
	let quote = "";
	let depth = 0;
	let redirect: "" | "file" | "heredoc" = "";
	function finishWord() {
		if (started) {
			if (redirect === "heredoc") heredocs.push(word);
			else if (!redirect) groups.at(-1)!.words.push({ text: word, literal });
			redirect = "";
		}
		word = "";
		started = false;
		literal = true;
	}
	function finishCommand(pipeline = false) {
		finishWord();
		redirect = "";
		const group = groups.at(-1)!;
		if (pipeline) group.pipeline = true;
		if (group.words.length)
			groups.push({ words: [], pipeline, piped: pipeline, depth });
		else group.depth = depth;
	}
	for (let i = 0; i < cmd.length; i++) {
		const c = cmd[i]!;
		const next = cmd[i + 1];
		if (c === "\\" && quote !== "'") {
			i++;
			if (next === undefined || next === "\n") continue;
			if (literal) {
				if (quote && !/["\\$\x60]/.test(next)) word += "\\";
				word += next;
			}
		} else if (quote !== "'" && (c === "$" || c === "\x60")) {
			literal = false;
			if (c === "\x60") i = skipExpansion(cmd, i + 1, "", c);
			else if (next === "(") i = skipExpansion(cmd, i + 1, "(", ")");
			else if (next === "{") i = skipExpansion(cmd, i + 1, "{", "}");
		} else if (quote) {
			if (c === quote) quote = "";
			else if (literal) word += c;
		} else if (c === "'" || c === '"') quote = c;
		else if (c === "#" && !started) {
			const end = cmd.indexOf("\n", i);
			i = (end < 0 ? cmd.length : end) - 1;
			continue;
		} else if (c === "<" || c === ">" || (c === "&" && next === ">")) {
			if ((c === "<" || c === ">") && next === "(") {
				literal = false;
				i = skipExpansion(cmd, i + 1, "(", ")");
				started = true;
				continue;
			}
			if (c === "<") redirectedInput = true;
			// The number in 2>file names a descriptor, not an argument.
			if (/^\d+$/.test(word)) started = false;
			finishWord();
			const operator = /^(?:&>>?|<<<|<<-?|>>|[<>][&|>]?)/.exec(
				cmd.slice(i, i + 3),
			)!;
			i += operator[0].length - 1;
			redirect = /^<<-?$/.test(operator[0]) ? "heredoc" : "file";
			continue;
		} else if (c === "(" || c === ")") {
			depth = Math.max(0, depth + (c === "(" ? 1 : -1));
			finishCommand();
			if (c === ")") {
				const pending = groups.at(-1)!;
				pending.restoreDepth = Math.min(pending.restoreDepth ?? depth, depth);
			}
			continue;
		} else if (/[ \t]/.test(c)) {
			finishWord();
			continue;
		} else if (/[\n;|&]/.test(c)) {
			const pipeline = c === "|" && next !== "|";
			if (c !== "\n" && (next === c || (pipeline && next === "&"))) i++;
			finishCommand(pipeline);
			if (c === "\n") i = skipHeredocs(cmd, i, heredocs);
			continue;
		} else if ("*?{}[]".includes(c) || (c === "~" && !started)) literal = false;
		else if (literal) word += c;
		started = true;
	}
	finishWord();
	return {
		commands: groups.filter((group) => group.words.length),
		redirectedInput,
	};
}
