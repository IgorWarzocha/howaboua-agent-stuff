import type { ElementTarget } from "../cdp/actions/element.ts";
import { parseKeyChord } from "../cdp/actions/key.ts";
import { HISTORY_MOVES } from "../cdp/actions/page.ts";
import { SCROLL_DIRECTIONS } from "../cdp/actions/scroll.ts";
import type { DialogAnswer } from "../cdp/effects.ts";
import type { SnapshotResponseLength } from "../cdp/snapshot-contract.ts";
import {
	BROWSER_ACTIONS,
	type BrowserAction,
	type BrowserOperation,
} from "./operation.ts";

const fields = (...names: string[]) =>
	new Set(["action", "response_length", ...names]);

const ACTION_FIELDS: Record<BrowserAction, ReadonlySet<string>> = {
	start: fields(),
	tabs: fields("query", "offset", "owned_only"),
	open: fields("ref_id", "url", "lineno"),
	show: fields("ref_id"),
	close: fields("ref_id"),
	find: fields("ref_id", "pattern", "lineno"),
	click: fields("ref_id", "id", "selector", "x", "y", "accept_dialog"),
	type: fields("ref_id", "id", "text", "accept_dialog"),
	fill: fields("ref_id", "id", "selector", "value", "accept_dialog"),
	press: fields("ref_id", "key", "accept_dialog"),
	hover: fields("ref_id", "id", "selector"),
	scroll: fields("ref_id", "to", "id", "selector"),
	upload: fields("ref_id", "id", "selector", "files", "accept_dialog"),
	wait: fields(
		"ref_id",
		"selector",
		"text",
		"url_includes",
		"gone",
		"timeout_ms",
	),
	screenshot: fields("ref_id", "id", "selector"),
	html: fields("ref_id", "id", "selector"),
	navigate: fields("ref_id", "url", "go", "accept_dialog"),
	evaluate: fields("ref_id", "expression", "accept_dialog"),
	network: fields("ref_id"),
	load_all: fields("ref_id", "selector", "interval_ms", "accept_dialog"),
	raw: fields("ref_id", "method", "params"),
	read_result: fields("handle", "offset"),
	discard_result: fields("handle"),
	stop: fields("ref_id"),
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(`${field} must be a non-empty string`);
	}
	return value.trim();
}

export function optionalString(
	value: unknown,
	field: string,
): string | undefined {
	if (value === undefined) return undefined;
	return requiredString(value, field);
}

function requiredRef(value: unknown, action: BrowserAction): string {
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(
			`${action} requires a ref_id returned by tabs; call tabs first`,
		);
	}
	return value.trim();
}

function offset(value: unknown, field = "offset", fallback = 0): number {
	if (value === undefined) return fallback;
	if (!Number.isInteger(value) || Number(value) < 0) {
		throw new Error(`${field} must be a non-negative integer`);
	}
	return Number(value);
}

function line(value: unknown): number {
	const parsed = offset(value, "lineno", 1);
	if (parsed < 1) throw new Error("lineno must be at least 1");
	return parsed;
}

function elementId(value: unknown): number | undefined {
	if (value === undefined) return undefined;
	if (!Number.isInteger(value) || Number(value) < 1) {
		throw new Error("id must be a positive integer from open/find");
	}
	return Number(value);
}

export function elementTarget(
	value: Record<string, unknown>,
	action: BrowserAction,
): ElementTarget {
	const id = elementId(value["id"]);
	const selector = optionalString(value["selector"], "selector");
	if (id !== undefined && selector === undefined) return { id };
	if (selector !== undefined && id === undefined) return { selector };
	throw new Error(action + " requires exactly one of id or selector");
}

export function dialogAnswer(value: unknown): { accept_dialog?: DialogAnswer } {
	if (value === undefined) return {};
	if (typeof value !== "boolean" && typeof value !== "string")
		throw new Error("accept_dialog must be a boolean or the text to answer");
	return { accept_dialog: value };
}

function oneOf<const T extends string>(
	value: unknown,
	allowed: readonly T[],
	field: string,
): T {
	const found = allowed.find((one) => one === value);
	if (!found) throw new Error(`${field} must be one of: ${allowed.join(", ")}`);
	return found;
}

function responseLength(value: unknown): SnapshotResponseLength {
	if (value === undefined) return "medium";
	if (value !== "short" && value !== "medium" && value !== "long") {
		throw new Error("response_length must be one of: short, medium, long");
	}
	return value;
}

function resultHandle(value: unknown): string {
	const handle = requiredString(value, "handle");
	if (!/^[a-f0-9-]{36}$/.test(handle)) {
		throw new Error("handle is invalid");
	}
	return handle;
}

function browserAction(value: unknown): BrowserAction {
	if (
		typeof value !== "string" ||
		!BROWSER_ACTIONS.includes(value as BrowserAction)
	) {
		throw new Error(`action must be one of: ${BROWSER_ACTIONS.join(", ")}`);
	}
	return value as BrowserAction;
}

export function parseBrowserOperation(value: unknown): BrowserOperation {
	if (!isRecord(value)) throw new Error("input must be a JSON object");
	const action = browserAction(value["action"]);
	const unknown = Object.keys(value).filter(
		(key) => !ACTION_FIELDS[action].has(key),
	);
	if (unknown.length > 0) {
		throw new Error(`unknown ${action} field(s): ${unknown.join(", ")}`);
	}
	if (action === "start") return { action };
	if (action === "tabs") {
		const query = optionalString(value["query"], "query");
		const ownedOnly = value["owned_only"];
		if (ownedOnly !== undefined && typeof ownedOnly !== "boolean")
			throw new Error("owned_only must be a boolean");
		return {
			action,
			...(query ? { query } : {}),
			offset: offset(value["offset"]),
			...(ownedOnly === undefined ? {} : { owned_only: ownedOnly }),
		};
	}
	if (action === "open") {
		const refId = optionalString(value["ref_id"], "ref_id");
		const url = optionalString(value["url"], "url");
		if (Boolean(refId) === Boolean(url)) {
			throw new Error("open requires exactly one of ref_id or url");
		}
		if (url) return { action, url };
		if (!refId) throw new Error("open requires ref_id or url");
		return {
			action,
			ref_id: refId,
			lineno: line(value["lineno"]),
			response_length: responseLength(value["response_length"]),
		};
	}
	if (action === "find") {
		return {
			action,
			ref_id: requiredRef(value["ref_id"], action),
			pattern: requiredString(value["pattern"], "pattern"),
			lineno: line(value["lineno"]),
			response_length: responseLength(value["response_length"]),
		};
	}
	if (action === "read_result") {
		return {
			action,
			handle: resultHandle(value["handle"]),
			offset: offset(value["offset"]),
		};
	}
	if (action === "discard_result") {
		return { action, handle: resultHandle(value["handle"]) };
	}
	if (action === "stop") {
		const refId = optionalString(value["ref_id"], "ref_id");
		return { action, ...(refId ? { ref_id: refId } : {}) };
	}

	const refId = requiredRef(value["ref_id"], action);
	const answer = dialogAnswer(value["accept_dialog"]);
	if (action === "network" || action === "show" || action === "close")
		return { action, ref_id: refId };
	if (action === "navigate") {
		const url = optionalString(value["url"], "url");
		if (Boolean(url) === (value["go"] !== undefined))
			throw new Error("navigate requires exactly one of url or go");
		return url
			? { action, ref_id: refId, url, ...answer }
			: {
					action,
					ref_id: refId,
					go: oneOf(value["go"], HISTORY_MOVES, "go"),
					...answer,
				};
	}
	if (action === "hover")
		return { action, ref_id: refId, ...elementTarget(value, action) };
	if (action === "scroll") {
		if (value["to"] === undefined)
			return { action, ref_id: refId, ...elementTarget(value, action) };
		if (value["id"] !== undefined || value["selector"] !== undefined)
			throw new Error("scroll requires exactly one of to, id or selector");
		return {
			action,
			ref_id: refId,
			to: oneOf(value["to"], SCROLL_DIRECTIONS, "to"),
		};
	}
	if (action === "upload") {
		const files = value["files"];
		if (
			!Array.isArray(files) ||
			!files.length ||
			!files.every((file) => typeof file === "string" && file.trim())
		)
			throw new Error("files must be a non-empty array of absolute paths");
		return {
			action,
			ref_id: refId,
			...elementTarget(value, action),
			files,
			...answer,
		};
	}
	if (action === "evaluate") {
		return {
			action,
			ref_id: refId,
			expression: requiredString(value["expression"], "expression"),
			...answer,
		};
	}
	if (action === "click") {
		const id = elementId(value["id"]);
		const selector = optionalString(value["selector"], "selector");
		const hasX = value["x"] !== undefined;
		const hasY = value["y"] !== undefined;
		let coordinates: { x: number; y: number } | undefined;
		if (hasX !== hasY) {
			throw new Error("click coordinates require both x and y");
		}
		if (
			hasX &&
			(typeof value["x"] !== "number" ||
				!Number.isFinite(value["x"]) ||
				typeof value["y"] !== "number" ||
				!Number.isFinite(value["y"]))
		) {
			throw new Error("x and y must be finite CSS-pixel numbers");
		}
		if (typeof value["x"] === "number" && typeof value["y"] === "number") {
			coordinates = { x: value["x"], y: value["y"] };
		}
		if (
			Number(id !== undefined) + Number(Boolean(selector)) + Number(hasX) !==
			1
		) {
			throw new Error("click requires exactly one of id, selector, or x+y");
		}
		if (id !== undefined) return { action, ref_id: refId, id, ...answer };
		if (selector) return { action, ref_id: refId, selector, ...answer };
		if (coordinates) {
			return { action, ref_id: refId, ...coordinates, ...answer };
		}
		throw new Error("click requires id, selector, or x+y");
	}
	if (action === "type") {
		if (typeof value["text"] !== "string" || value["text"].length === 0) {
			throw new Error("text must be a non-empty string");
		}
		const id = elementId(value["id"]);
		return {
			action,
			ref_id: refId,
			...(id === undefined ? {} : { id }),
			text: value["text"],
			...answer,
		};
	}
	if (action === "screenshot" || action === "html") {
		const id = elementId(value["id"]);
		const selector = optionalString(value["selector"], "selector");
		if (id !== undefined && selector) {
			throw new Error(`${action} accepts id or selector, not both`);
		}
		return {
			action,
			ref_id: refId,
			...(id === undefined ? {} : { id }),
			...(selector ? { selector } : {}),
		};
	}
	if (action === "fill") {
		const target = elementTarget(value, action);
		const fillValue = value["value"];
		if (typeof fillValue !== "string" && typeof fillValue !== "boolean") {
			throw new Error("value must be text or a boolean for checkbox/radio");
		}
		return { action, ref_id: refId, ...target, value: fillValue, ...answer };
	}
	if (action === "press") {
		const key = requiredString(value["key"], "key");
		parseKeyChord(key);
		return { action, ref_id: refId, key, ...answer };
	}
	if (action === "wait") {
		const conditions = ["selector", "text", "url_includes"] as const;
		const provided = conditions.filter((field) => value[field] !== undefined);
		const field = provided[0];
		if (provided.length !== 1 || !field) {
			throw new Error(
				"wait requires exactly one of selector, text, or url_includes",
			);
		}
		const match = value[field];
		if (typeof match !== "string" || !match.trim()) {
			throw new Error(`${field} must be a non-empty string`);
		}
		const timeout = value["timeout_ms"] ?? 10_000;
		if (
			!Number.isInteger(timeout) ||
			Number(timeout) < 1 ||
			Number(timeout) > 60_000
		) {
			throw new Error("timeout_ms must be an integer from 1 to 60000");
		}
		const gone = value["gone"];
		if (gone !== undefined && typeof gone !== "boolean")
			throw new Error("gone must be a boolean");
		const base = {
			action,
			ref_id: refId,
			timeout_ms: Number(timeout),
			...(gone === true && { gone }),
		} as const;
		if (field === "selector") return { ...base, selector: match };
		if (field === "text") return { ...base, text: match };
		return { ...base, url_includes: match };
	}
	if (action === "load_all") {
		const interval = value["interval_ms"] ?? 1_500;
		if (
			!Number.isInteger(interval) ||
			Number(interval) < 0 ||
			Number(interval) > 60_000
		) {
			throw new Error("interval_ms must be an integer from 0 to 60000");
		}
		return {
			action,
			ref_id: refId,
			selector: requiredString(value["selector"], "selector"),
			interval_ms: Number(interval),
			...answer,
		};
	}
	if (action === "raw") {
		const params = value["params"] ?? {};
		if (!isRecord(params)) {
			throw new Error("params must be an object when provided");
		}
		return {
			action,
			ref_id: refId,
			method: requiredString(value["method"], "method"),
			params,
		};
	}
	throw new Error(`unsupported action: ${action}`);
}

export function isRecordValue(
	value: unknown,
): value is Record<string, unknown> {
	return isRecord(value);
}
