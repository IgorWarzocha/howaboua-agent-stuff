// What a server gets from Pi beside its address or command: a web address's headers, a program's environment variables.
// They often hold a key, so only their names are ever shown.
import {
	allow,
	arr,
	deny,
	constant,
	checkValue,
	map,
	method,
	nul,
	obj,
	Server,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { McpTransport } from "./contract.ts";
import { mcpPlugin } from "./plugin.ts";

export const ValueName = str({
	min: 1,
	max: 200,
	pattern: "^[!#$%&'*+.^_`|~0-9A-Za-z-]+$",
});
/** No line breaks or other control characters. */
const Value = str({
	min: 1,
	max: 16_384,
	pattern: "^[^\\x00-\\x08\\x0a-\\x1f\\x7f]+$",
});
export const SentValues = map(Value);
export type SentValues = Static<typeof SentValues>;

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED =
	/^(accept|connection|content-length|content-type|host|last-event-id|mcp-.*|transfer-encoding|upgrade)$/i;

/** Why a name can't be used, if so. */
export function nameProblem(
	kind: McpTransport["kind"],
	name: string,
): "badVariable" | "badHeader" | "reservedHeader" | undefined {
	if (kind === "stdio") return VARIABLE.test(name) ? undefined : "badVariable";
	if (RESERVED.test(name)) return "reservedHeader";
	return /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ? undefined : "badHeader";
}

/** Values typed for a server that isn't made yet. They wait on Pi's server, so the make itself never carries them. */
export const McpValueDraft = mcpPlugin.remote("value-draft", {
	version: 1,
	params: { draft: str({ min: 16, max: 100 }) },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { names: arr(str()) },
	methods: {
		put: method(obj({ name: ValueName, value: Value }), nul()),
		remove: method(obj({ name: ValueName }), nul()),
	},
});

const NOBODY = constant(deny("mcp: only for people"));
const PERSON = constant(allow({}));
export const admitPeople = (_params: unknown, principal: { kind: string }) =>
	principal.kind === "person" ? PERSON : NOBODY;

/** Pi fills in no variables of an mcp.json file. */
export const hasVariable = (text: string) => /\$\{[^}]*\}/.test(text);

/** Why a file's headers or variables can't be used, if so. Never quotes a value. */
export function valuesProblem(
	kind: McpTransport["kind"],
	values: SentValues,
): string | undefined {
	const what = kind === "http" ? "header" : "variable";
	for (const [name, value] of Object.entries(values)) {
		if (nameProblem(kind, name)) return `the ${what} ${name} can't be set`;
		if (hasVariable(value))
			return `the ${what} ${name} has a variable: write the value itself`;
		if (checkValue(Value, value) !== undefined)
			return `the ${what} ${name} is empty, too long or has a line break`;
	}
	return undefined;
}
