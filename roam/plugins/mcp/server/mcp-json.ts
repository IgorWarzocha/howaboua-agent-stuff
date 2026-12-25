// This Pi's mcp.json and what each of its entries says. Reasons never quote a value: the file can hold secrets.
import {
	checkValue,
	isFullPath,
	type JsonValue,
	map,
	obj,
	opt,
	type Static,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	defineConfigFile,
	validateMcpServerConfig,
} from "@earendil-works/pi-roam/v1/server";
import { McpServerInput } from "../contract.ts";
import { mcpPlugin } from "../plugin.ts";
import { hasVariable, type SentValues, valuesProblem } from "../sent-values.ts";
import { isObject } from "../shared/protocol.ts";

const McpFileSchema = obj({ mcpServers: opt(map(unknown())) });
export type McpFileValue = Static<typeof McpFileSchema>;

export const McpFile = defineConfigFile({
	name: "mcp.json",
	format: "json",
	schema: McpFileSchema,
	display: { "/mcpServers/*": "present" },
	reporters: [mcpPlugin.id("keeper")],
});

export type FileEntry =
	| {
			readonly kind: "server";
			readonly input: McpServerInput;
			/** Its headers or environment variables. */
			readonly values: SentValues;
			/** What it says that these servers have no place for. */
			readonly ignored: readonly string[];
	  }
	| { readonly kind: "disabled" }
	| { readonly kind: "refused"; readonly reason: string };

const MAX_KEY = 200;
const REFUSED = ["oauth", "auth", "runOn", "shared"];
const IGNORED = ["timeout", "protocol"];

const refused = (reason: string): FileEntry => ({ kind: "refused", reason });

export function readEntry(name: string, raw: JsonValue): FileEntry {
	if (!isObject(raw)) return refused("an entry must be an object");
	if (raw["enabled"] === false) return { kind: "disabled" };
	if (raw["enabled"] !== undefined && raw["enabled"] !== true)
		return refused("enabled must be true or false");
	if (name.length > MAX_KEY)
		return refused(`a server's name is at most ${MAX_KEY} characters`);
	const unsupported = REFUSED.find((field) => raw[field] !== undefined);
	if (unsupported === "oauth")
		return refused("sign in with your own app from its Settings instead");
	if (unsupported)
		return refused(`"${unsupported}" isn't supported in this Pi's mcp.json`);
	const checked = validateMcpServerConfig(name, raw);
	if (checked.kind === "invalid") return refused(checked.error);

	const values =
		(checked.kind === "http" ? checked.config.headers : checked.config.env) ??
		{};
	const wrong = valuesProblem(checked.kind, values);
	if (wrong) return refused(wrong);

	let transport: McpServerInput["transport"];
	if (checked.kind === "http") {
		const { url } = checked.config;
		if (hasVariable(url)) return refused("the address has a variable");
		const { password, username } = new URL(url);
		if (username || password)
			return refused("the address carries a login: sign in from its Settings");
		transport = { kind: "http", url };
	} else {
		const { args = [], command, cwd } = checked.config;
		if ([command, ...args, cwd ?? ""].some((word) => hasVariable(word)))
			return refused("the command, its arguments or its folder has a variable");
		if (cwd !== undefined && !isFullPath(cwd))
			return refused("cwd must be a full path");
		transport = {
			kind: "stdio",
			command,
			args,
			...(cwd === undefined ? {} : { folder: cwd }),
		};
	}
	const input: McpServerInput = { transport };
	const failed = checkValue(McpServerInput, input);
	if (failed !== undefined) return refused(`not a usable server (${failed})`);
	return {
		kind: "server",
		input,
		values,
		ignored: IGNORED.filter((field) => raw[field] !== undefined),
	};
}
