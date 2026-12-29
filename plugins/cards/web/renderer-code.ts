// The code that draws cards. A megabyte, so it is fetched with the first card and kept for the others.
import { RENDERER } from "../frame-routes.ts";

let code: Promise<string> | undefined;

export function rendererCode(): Promise<string> {
	code ??= fetch(RENDERER).then(
		(answer) => {
			if (answer.ok) return answer.text();
			code = undefined;
			throw new Error(`${answer.status} ${answer.statusText}`);
		},
		(failure: unknown) => {
			code = undefined;
			throw failure;
		},
	);
	return code;
}
