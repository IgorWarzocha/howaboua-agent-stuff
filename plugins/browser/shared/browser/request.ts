import { BROWSER_ACTIONS, type BrowserOperation } from "./operation.ts";
import { isRecordValue, parseBrowserOperation } from "./parse-operation.ts";

export type BrowserRequest =
	| { discovery: true }
	| { operations: BrowserOperation[]; host?: string | undefined };

const BATCH_FIELDS = new Set(["host", "response_length", ...BROWSER_ACTIONS]);

function requestHost(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !value.trim()) {
		throw new Error("host must be a non-empty string");
	}
	return value.trim();
}

export function decodeBrowserInput(input: unknown): unknown {
	if (typeof input !== "string") return input;
	try {
		return JSON.parse(input.trim());
	} catch (error) {
		throw new Error(
			"input must be valid JSON: " +
				(error instanceof Error ? error.message : String(error)),
			{ cause: error },
		);
	}
}

export function parseBrowserRequest(input: unknown): BrowserRequest {
	if (input === undefined) return { discovery: true };
	const value = decodeBrowserInput(input);
	if (!isRecordValue(value)) {
		throw new Error("input must be a JSON object");
	}
	if (Object.keys(value).length === 0) return { discovery: true };
	if (Object.hasOwn(value, "action")) {
		const host = requestHost(value["host"]);
		const { host: _host, ...actionValue } = value;
		const operation = parseBrowserOperation(actionValue);
		return { operations: [operation], ...(host ? { host } : {}) };
	}
	const unknown = Object.keys(value).filter((key) => !BATCH_FIELDS.has(key));
	if (unknown.length > 0) {
		throw new Error(`unknown browser field(s): ${unknown.join(", ")}`);
	}
	const host = requestHost(value["host"]);
	const responseLength = value["response_length"] ?? "medium";
	const operations: BrowserOperation[] = [];
	for (const action of BROWSER_ACTIONS) {
		const items = value[action];
		if (items === undefined) continue;
		if (!Array.isArray(items) || items.length === 0) {
			throw new Error(`${action} must be a non-empty array`);
		}
		for (const [index, item] of items.entries()) {
			if (!isRecordValue(item)) {
				throw new Error(`${action}[${index}] must be an object`);
			}
			const readsPage =
				action === "find" || (action === "open" && !item["url"]);
			const reserved = [
				"action",
				"host",
				...(readsPage ? ["response_length"] : []),
			].filter((key) => Object.hasOwn(item, key));
			if (reserved.length > 0) {
				throw new Error(
					`${action}[${index}] has top-level field(s): ${reserved.join(", ")}`,
				);
			}
			operations.push(
				parseBrowserOperation({
					action,
					...item,
					...(readsPage ? { response_length: responseLength } : {}),
				}),
			);
		}
	}
	if (operations.length === 0) {
		throw new Error(
			`provide at least one operation: ${BROWSER_ACTIONS.join(", ")}`,
		);
	}
	return { operations, ...(host ? { host } : {}) };
}

export function prepareBrowserInput(input: unknown): { command?: string } {
	if (input === undefined) return {};
	if (typeof input === "string") return { command: input };
	if (!isRecordValue(input)) {
		throw new Error("browser input must be a command envelope or JSON request");
	}
	if (Object.hasOwn(input, "command")) {
		if (typeof input["command"] !== "string") {
			throw new Error("browser command must be a JSON request string");
		}
		return { ...input, command: input["command"] };
	}
	// Resume old object calls without changing their stored history representation.
	parseBrowserRequest(input);
	return { command: JSON.stringify(input) };
}
