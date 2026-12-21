import { isStockTool } from "./roam-scaffold.ts";

const descriptions = new Map<string, readonly [string, string]>([
	[
		"handoff",
		[
			"Call directly only when the person asks for a handoff, never for context length. Compaction handles that. After this round your text starts a fresh context in this conversation. Earlier messages stay in the transcript but leave context. Include the goal, state, decisions, open items and relevant files.",
			"Direct only on person’s explicit handoff request. Never initiate, even for length (compaction handles it). After round: same conversation, transcript intact, fresh context starting with your text alone. Include goal, state, decisions, open items, files.",
		],
	],
	[
		"read",
		[
			"Read text or attached images (jpg, png, gif, webp, bmp). Text stops at 2,000 lines or 50 KB, whichever comes first. Page with offset/limit until complete when needed.",
			"Text or image attachment (jpg/png/gif/webp/bmp). Text cap: first of 2,000 lines/50 KB. Page via offset/limit until complete as needed.",
		],
	],
	[
		"write",
		[
			"Create or overwrite a file and create missing parent directories.",
			"Create/overwrite file, creating missing parents.",
		],
	],
	[
		"edit",
		[
			"Replace exact text in one file. Each oldText must uniquely match the original without overlap. Merge nearby or same-block changes. Don’t join distant edits with large unchanged spans.",
			"One file: exact, unique, nonoverlapping oldText matches against original. Merge nearby/same-block edits. Don’t bridge distant edits with unchanged spans.",
		],
	],
	[
		"bash",
		[
			"Run Bash in the working directory with optional timeout in seconds. Combined stdout/stderr keeps the last 2,000 lines or 50 KB, whichever is smaller. On truncation a temp file holds full output.",
			"Bash in cwd. Timeout in seconds. Combined stdout/stderr tail: 2,000 lines or 50 KB, whichever smaller. Truncated→full output in temp file.",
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

export function tailorDescription<T extends { name: string }>(
	tool: T,
	compact: boolean,
): T {
	const pair = descriptions.get(tool.name);
	return pair && isStockTool(tool)
		? { ...tool, description: pair[compact ? 1 : 0] }
		: tool;
}
