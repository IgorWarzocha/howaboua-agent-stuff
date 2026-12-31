import {
	dialogAnswer,
	elementTarget,
	optionalString,
} from "../shared/browser/parse-operation.ts";
import { parseBrowserRequest } from "../shared/browser/request.ts";

function transfer(value: Record<string, unknown>) {
	const { action, ref_id, host: _host, ...rest } = value;
	const ref = optionalString(ref_id, "ref_id");
	if (!ref) throw new Error("Transfer requires ref_id");
	if (action === "download") {
		const { url, as, ...extra } = rest;
		const source = typeof url === "string" ? URL.parse(url) : null;
		if (
			(as !== undefined && as !== "document") ||
			!source ||
			!["http:", "https:", "blob:"].includes(source.protocol) ||
			!/^https?:/.test(source.origin) ||
			source.username ||
			source.password ||
			Object.keys(extra).length
		)
			throw new Error(
				"download expects ref_id, absolute HTTP(S) or blob url and optional as:document",
			);
		return {
			action,
			ref_id: ref,
			url: source.href,
			origin: source.origin,
			...(as === "document" && { as: "document" as const }),
		} as const;
	}
	const { things, id, selector, accept_dialog, origin, ...extra } = rest;
	const destination = typeof origin === "string" ? URL.parse(origin) : null;
	if (
		!destination ||
		!["http:", "https:"].includes(destination.protocol) ||
		destination.href !== destination.origin + "/"
	)
		throw new Error('things requires tab origin, e.g. "https://example.com"');
	if (
		Object.keys(extra).length ||
		!Array.isArray(things) ||
		!things.length ||
		!things.every((id): id is string => typeof id === "string" && !!id.trim())
	)
		throw new Error(
			"upload expects things:[Thing IDs] or files:[absolute paths], not both",
		);
	return {
		action: "upload" as const,
		ref_id: ref,
		origin: destination.origin,
		things,
		...elementTarget({ id, selector }, "upload"),
		...dialogAnswer(accept_dialog),
	};
}
export type Transfer = ReturnType<typeof transfer>;

// Execution and Guardian must agree about which single actions move native media.
export function parseRoamRequest(value: Record<string, unknown>) {
	if (
		value["action"] === "download" ||
		(value["action"] === "upload" && "things" in value)
	)
		return {
			host: optionalString(value["host"], "host"),
			operations: [transfer(value)],
		};
	return parseBrowserRequest(value);
}
