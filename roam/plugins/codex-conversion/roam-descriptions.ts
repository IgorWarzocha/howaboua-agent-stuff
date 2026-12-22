import { isStockTool } from "./roam-scaffold.ts";

const descriptions = new Map<string, readonly [string, string]>([
	[
		"handoff",
		[
			"Call directly only when the person asks for a handoff, never for context length. Compaction handles that. After this round your text starts a fresh context in this conversation. Earlier messages stay in the transcript but leave context. Include the goal, state, decisions, open items and relevant files",
			"Direct call only on explicit handoff request from person. Never initiate, even for length (compaction handles it). After round: same conversation, transcript intact, fresh context starting with your text alone. Include goal, state, decisions, open items, files",
		],
	],
	[
		"read",
		[
			"Inspect text or attached images (jpg, png, gif, webp, bmp). Text stops at 2,000 lines or 50 KB, whichever comes first. Page with offset/limit until complete when needed",
			"Text or image attachment (jpg/png/gif/webp/bmp). Text cap: first of 2,000 lines/50 KB. Page via offset/limit until complete as needed",
		],
	],
	[
		"write",
		[
			"Create or overwrite a file and create missing parent directories",
			"Create or overwrite file, adding missing parents",
		],
	],
	[
		"edit",
		[
			"Replace exact text in one file. Supply at least one replacement. Each oldText must uniquely match the original without overlap. Merge nearby or same-block changes. Don’t join distant edits with large unchanged spans",
			"One file, one or more replacements. Each oldText: exact, unique match against original. No overlaps. Merge nearby/same-block edits. Don’t bridge distant edits with unchanged spans",
		],
	],
	[
		"bash",
		[
			"Run a command in the working directory using Bash. Combined stdout/stderr keeps the last 2,000 lines or 50 KB, whichever is smaller. On truncation a temp file holds full output",
			"Shell command in cwd via Bash. Combined stdout/stderr tail: 2,000 lines or 50 KB, whichever smaller. Truncated→full output in temp file",
		],
	],
	[
		"codemode",
		[
			'Send a raw async JavaScript function body, not JSON or fences. Plain sandbox: no Node, browser, fetch or timers. Access files, commands and network via await tools.NAME(args) using offered tools and codemode namespaces. Expect JSON or text if untyped. Failures reject or appear in typed result fields: check them. Filter in script and return or text() results. Before first use, return await api(...) for namespace signatures (names if large), full docs by tool name or search {query, namespace?}. Batch lookups. … means truncated. Also console.log(), image(dataUrlOrImageBlock), exit(), persistent store(key,value)/load(key). Optional first line: // @options: {"max_output_tokens":10000,"timeout_ms":60000}',
			'Raw async JS body only (no JSON/fences). Sandbox: no Node/browser/fetch/timers. Files/commands/network via await tools.NAME(args) (offered + codemode namespaces). JSON or untyped text. Failure rejects or typed fields report it: check. Filter inside, return or text() results. Before first use: return await api(...) for namespace signatures (names if large), tool names→full docs, search {query,namespace?}. Batch lookups. …=cut. console.log(), image(dataUrlOrImageBlock), exit(), persistent store(key,value)/load(key). Optional first line: // @options: {"max_output_tokens":10000,"timeout_ms":60000}',
		],
	],
]);

// The fingerprint covers the entire declaration, including nested schemas.
// Keep unknown tools and the transcript's original declarations untouched.
type StockSchema = {
	description?: string;
	properties?: Record<string, StockSchema>;
	items?: StockSchema;
};

const argumentDescriptions = new Map<string, readonly [string, string]>([
	["path", ["Relative or absolute file path", "Relative or absolute path"]],
	["offset", ["First line to include, starting at 1", "First line, 1-based"]],
	["limit", ["Maximum lines to return", "Line cap"]],
	[
		"timeout",
		[
			"Seconds until termination. No timeout by default",
			"Seconds. Default: no timeout",
		],
	],
]);

function tailorArguments(schema: StockSchema, compact: boolean) {
	for (const [name, field] of Object.entries(schema.properties ?? {})) {
		const pair = argumentDescriptions.get(name);
		if (pair) field.description = pair[compact ? 1 : 0];
		else delete field.description;
		if (field.items) tailorArguments(field.items, compact);
	}
}

export function tailorDescription<
	T extends { name: string; parameters: object },
>(tool: T, compact: boolean): T {
	const pair = descriptions.get(tool.name);
	if (!pair || !isStockTool(tool)) return tool;
	const parameters = structuredClone(tool.parameters);
	tailorArguments(parameters, compact);
	return { ...tool, parameters, description: pair[compact ? 1 : 0] };
}
