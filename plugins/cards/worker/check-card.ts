// Finds what would leave a card broken, before the person sees it. Small slips are let through in silence: told about
// one, the agent draws the whole card again.
import { parseCard, requiredProps } from "../shared/card-parser.js";

type Problem = ReturnType<typeof parseCard>["meta"]["errors"][number];

const MAX = 8;
const EDITS = new Set([
	"Append",
	"Prepend",
	"Remove",
	"RemoveAt",
	"Update",
	"Toggle",
]);
/** An edit right inside one of these is worked out and thrown away. */
const ACTS = new Set(["Action", "Button", "IconButton", "Pressable"]);

export function checkCard(card: string): string[] {
	const { meta, root, rootExpression } = parseCard(card);
	const problems = [...mistakes(card)];
	for (const error of meta.errors)
		if (!harmless(error)) problems.push(described(error));
	if (meta.incomplete) problems.push("Cut off: a bracket or quote is open");
	for (const name of meta.unresolved)
		problems.push(
			`${name} is used but has no ${name} = line. A name from @Each works only inside that @Each`,
		);
	if (!root && !rootExpression && !problems.length)
		problems.push("Nothing to show. First line: root = Col([...])");
	return [...new Set(problems)].slice(0, MAX);
}

/** An optional setting with a wrong value falls back to its default. */
function harmless({ code, component, path }: Problem): boolean {
	if (code === "excess-args") return true;
	const prop = path.split("/")[1] ?? "";
	return code === "type-mismatch" && !requiredProps(component).includes(prop);
}

function described({ message, statementId }: Problem): string {
	return statementId ? `${statementId}: ${message}` : message;
}

/** What the language accepts but doesn't do. */
function* mistakes(card: string): Generator<string> {
	// Keep image calls visible without matching examples inside text or code.
	const code = card.replace(/"(?:\\.|[^"\\])*"/g, (literal: string) =>
		literal.startsWith('"img:') || /^"\s*data:/i.test(literal) ? '"src"' : '""',
	);
	if (/\bImage\s*\(\s*""\s*[,)]/.test(code))
		yield 'Image cannot load web URLs or files. Ask for {parts:["Image"]} and copy a listed alias';
	if (/\+\s*\[/.test(code))
		yield "+ cannot join lists. Add with @Append(list, item), join with @Concat(a, b)";
	const open: string[] = [];
	for (const [token, name] of code.matchAll(/(@?[A-Za-z]\w*)\(|[()]/g)) {
		if (token === ")") {
			open.pop();
			continue;
		}
		if (name && EDITS.has(name.slice(1)) && name.startsWith("@")) {
			const around = open.findLast((outer) => outer !== "");
			if (around && ACTS.has(around))
				yield `${name} alone changes nothing. Save it: @Set($items, ${name}($items, ...))`;
		}
		open.push(name ?? "");
	}
}
