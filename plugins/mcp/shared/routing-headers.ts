// Request headers MCP extensions need over HTTP. Pi's client sets `Mcp-Name` for the core methods only.
import { isObject, type JsonObject } from "./protocol.ts";

const NAMED_BY: Readonly<Record<string, string>> = {
	"events/poll": "name",
	"events/stream": "name",
	"events/subscribe": "name",
	"events/unsubscribe": "name",
	"tasks/get": "taskId",
	"tasks/update": "taskId",
	"tasks/cancel": "taskId",
};

const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export interface HeaderBinding {
	readonly path: readonly string[];
	readonly header: string;
}

function headerValue(value: string): string {
	const plain =
		value !== "" &&
		value === value.trim() &&
		/^[\x20-\x7e]*$/.test(value) &&
		!/^=\?base64\?.*\?=$/s.test(value);
	return plain
		? value
		: `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/**
 * The arguments an event type mirrors into `Mcp-Param-*` headers; undefined when its annotations break
 * the transport's rules, which makes the event type unusable over HTTP.
 */
export function headerBindings(
	inputSchema: JsonObject,
): HeaderBinding[] | undefined {
	const bindings: HeaderBinding[] = [];
	const seen = new Set<string>();
	let valid = true;
	const visit = (schema: unknown, path: readonly string[] | undefined) => {
		if (Array.isArray(schema)) {
			for (const item of schema) visit(item, undefined);
			return;
		}
		if (!isObject(schema)) return;
		const header = schema["x-mcp-header"];
		if (header !== undefined) {
			const types = [schema["type"]].flat().filter((type) => type !== "null");
			if (
				!path?.length ||
				typeof header !== "string" ||
				!HEADER_TOKEN.test(header) ||
				seen.has(header.toLowerCase()) ||
				types.length !== 1 ||
				!["string", "integer", "boolean"].includes(String(types[0]))
			) {
				valid = false;
				return;
			}
			seen.add(header.toLowerCase());
			bindings.push({ path, header });
		}
		for (const [key, value] of Object.entries(schema)) {
			if (
				["const", "default", "enum", "examples", "x-mcp-header"].includes(key)
			)
				continue;
			if (key === "properties" && path && isObject(value)) {
				for (const [name, property] of Object.entries(value))
					visit(property, [...path, name]);
			} else visit(value, undefined);
		}
	};
	visit(inputSchema, []);
	return valid ? bindings : undefined;
}

export type Fetch = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

/** The bindings of the tools and events a server listed, by name. */
export interface NamedBindings {
	readonly tools: ReadonlyMap<string, readonly HeaderBinding[]>;
	readonly events: ReadonlyMap<string, readonly HeaderBinding[]>;
}

/** `fetch` with the headers Pi's client leaves out: those of tasks, events and arguments. */
export function withRoutingHeaders(
	fetch: Fetch,
	bindings: NamedBindings,
): Fetch {
	return (input, init) => {
		if (init?.method !== "POST" || typeof init.body !== "string")
			return fetch(input, init);
		const headers = new Headers(init.headers);
		const method = headers.get("Mcp-Method") ?? "";
		const key = NAMED_BY[method];
		const bound =
			method === "tools/call"
				? bindings.tools
				: key === "name"
					? bindings.events
					: undefined;
		if (key === undefined && !bound) return fetch(input, init);
		const message: unknown = JSON.parse(init.body);
		const params = isObject(message) ? message["params"] : undefined;
		const name = isObject(params) ? params[key ?? "name"] : undefined;
		if (!isObject(params) || typeof name !== "string")
			return fetch(input, init);
		if (key !== undefined) headers.set("Mcp-Name", headerValue(name));
		for (const { path, header } of bound?.get(name) ?? []) {
			let value: unknown = params["arguments"];
			for (const part of path)
				value = isObject(value) ? value[part] : undefined;
			if (
				typeof value === "string" ||
				typeof value === "boolean" ||
				Number.isInteger(value)
			)
				headers.set("Mcp-Param-" + header, headerValue(String(value)));
		}
		return fetch(input, { ...init, headers });
	};
}
