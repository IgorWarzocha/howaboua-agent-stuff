import type { ElementRefs } from "../refs.ts";
import { asRecord, type CdpConnection } from "../types.ts";
import { callOn, type ElementTarget, withElement } from "./element.ts";

/** Puts files from the browser's machine into a file field. */
export function upload(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	files: readonly string[],
	signal?: AbortSignal,
): Promise<string> {
	return withElement(
		cdp,
		page,
		refs,
		target,
		async (element) => {
			const field = asRecord(
				await callOn(
					cdp,
					element,
					"function() { return { file: this.matches('input[type=file]'), many: this.multiple === true }; }",
					[],
					signal,
				),
			);
			if (field["file"] !== true)
				throw new Error(
					"Element is not a file field; look for input[type=file]",
				);
			if (files.length > 1 && field["many"] !== true)
				throw new Error("This field takes one file");
			await cdp.send(
				"DOM.setFileInputFiles",
				{ files, objectId: element.objectId },
				element.sessionId,
				signal,
			);
			return "Chose " + files.length + " file" + (files.length > 1 ? "s" : "");
		},
		signal,
	);
}
