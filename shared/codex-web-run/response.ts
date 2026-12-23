import {
	isAccessRejected,
	isCloudflareChallenge,
	type CodexToolHttpResponse,
} from "./codex-http/http.ts";

type ResultValue =
	| string
	| boolean
	| number
	| null
	| ResultValue[]
	| { [key: string]: ResultValue };
export type WebRunOutput = {
	output_text?: string;
	search_results?: ResultValue[];
};

/** Search results become model text, tool details and link previews. Sanitize
 * decoded values and keys together, including credentials escaped in JSON. */
function sanitize(
	value: unknown,
	redact: (text: string) => string,
): ResultValue {
	if (typeof value === "string") return redact(value);
	if (value === null || typeof value === "boolean") return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (Array.isArray(value)) return value.map((item) => sanitize(item, redact));
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [
				redact(key),
				sanitize(item, redact),
			]),
		);
	throw new Error("Web search returned non-JSON data");
}

function normalize(
	value: unknown,
	redact: (text: string) => string,
): WebRunOutput {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("web_run returned invalid JSON");
	const text = "output_text" in value ? value.output_text : undefined;
	const results = "search_results" in value ? value.search_results : undefined;
	if (typeof text === "string" || Array.isArray(results))
		return {
			...(typeof text === "string" && { output_text: redact(text) }),
			...(Array.isArray(results) && {
				search_results: results.map((item) => sanitize(item, redact)),
			}),
		};
	if (!("output" in value) || typeof value.output !== "string")
		throw new Error("web_run search returned no output");
	return {
		output_text: redact(value.output),
		search_results:
			"results" in value && Array.isArray(value.results)
				? value.results.map((item) => sanitize(item, redact))
				: [],
	};
}

export function searchResult(
	response: CodexToolHttpResponse,
	rejected?: () => string,
) {
	const { status, text, redact } = response;
	if (status < 200 || status >= 300) {
		if (isCloudflareChallenge(response))
			throw new Error(
				"Web search failed: HTTP 403 Cloudflare challenge. Try again later.",
			);
		if (status === 404 && text.includes('"Not Found"'))
			throw new Error("Web search unavailable on this route (HTTP 404).");
		if (isAccessRejected(response))
			throw new Error(
				rejected?.() ??
					"Web search access rejected. Ask the user to check configured provider access.",
			);
		throw new Error("Web search failed: HTTP " + status);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error("Unreadable web search response. Try again.");
	}
	const details = normalize(parsed, redact);
	return {
		text: details.output_text?.trim()
			? details.output_text
			: JSON.stringify(details, null, 2),
		details,
	};
}
