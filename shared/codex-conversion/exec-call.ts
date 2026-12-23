/** Only models that call exec with JSON see this. Grammar calls send the source alone. */
export const EXEC_CODE_DESCRIPTION = "Raw source, no Markdown fences";

const EXEC_GRAMMAR = String.raw`
start: pragma_source | plain_source
pragma_source: PRAGMA_LINE NEWLINE SOURCE
plain_source: SOURCE

PRAGMA_LINE: /[ \t]*\/\/ @exec:[^\r\n]*/
NEWLINE: /\r?\n/
SOURCE: /[\s\S]+/
`;

export const EXEC_CONSTRAINED_SAMPLING = {
	type: "grammar",
	variants: { openai_lark: EXEC_GRAMMAR },
} as const;

/**
 * Some models name the source `input`. Rename it in the reply itself, so the
 * saved call also replays on providers that read `code` from history.
 */
export function renameExecInput<Value>(
	args: Record<string, Value>,
): Record<string, Value> | undefined {
	if (typeof args["input"] !== "string" || args["code"] !== undefined)
		return undefined;
	const { input: code, ...rest } = args;
	return { ...rest, code };
}
