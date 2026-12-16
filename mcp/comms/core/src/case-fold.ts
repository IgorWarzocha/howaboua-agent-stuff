import { lookupFolding } from "unicode-case-folding";

const NON_ASCII = /[\u0080-\uffff]/;
const NON_ASCII_CODEPOINT = /\P{ASCII}/gu;
const ASCII_UPPER = /[A-Z]+/g;

/** Exact Unicode case folding with a native ASCII fast path. */
export function fastCaseFold(input: string): string {
	if (!NON_ASCII.test(input)) return input.toLowerCase();
	const nonAsciiFolded = input.replace(NON_ASCII_CODEPOINT, (char) => {
		const mapped = lookupFolding(char.codePointAt(0)!);
		return mapped ? String.fromCodePoint(...mapped) : char;
	});
	return nonAsciiFolded.replace(ASCII_UPPER, (run) => run.toLowerCase());
}
