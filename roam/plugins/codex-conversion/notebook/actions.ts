import {
	namedNotebookActions as namedActionsSchema,
	normalizeNotebookRequest,
	parseNotebookInput,
	retryAfterExec,
} from "../shared/notebook-controls.ts";
import { assertPsychoscriptPin } from "../shared/notebook-bindings.ts";
import { NOTEBOOK_DESCRIPTION, NOTEBOOK_INPUT } from "../shared/tool-copy.ts";
import {
	arr,
	bool,
	described,
	checkValue,
	type Context,
	int,
	type JsonObject,
	lit,
	nullable,
	obj,
	oneOf,
	opt,
	str,
	union,
	unknown,
	type Static,
} from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";

const names = arr(str(), { min: 1 });
const privateActions = union([
	obj({ action: lit("status"), query: opt(str()) }),
	obj({ action: lit("list"), query: opt(str()) }),
	obj({ action: lit("checkpoint") }),
	obj({ action: lit("restart") }),
	obj({ action: lit("diagnostics") }),
	obj({ action: lit("reset") }),
	obj({ action: lit("save"), name: str() }),
	obj({ action: lit("load"), name: str() }),
	obj({
		action: lit("pin"),
		names,
		hook: opt(union([oneOf("startup", "tool_result"), lit(false)])),
		checkpoint: opt(obj({ snapshot: str(), restore: str() })),
	}),
	obj({ action: lit("unpin"), names }),
	obj({ action: lit("release"), names }),
	obj({ action: lit("prune"), query: str() }),
]);

const namedActions = namedActionsSchema({
	bool,
	obj,
	opt,
	union,
	lit,
	cellNumber: int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
	nonempty: str({ min: 1 }),
});

type PrivateNotebookRequest = Static<typeof privateActions>;
type NamedNotebookRequest = Static<typeof namedActions>;
export type NotebookRequest = PrivateNotebookRequest | NamedNotebookRequest;
export type NotebookCaller = Pick<ToolExecutionApi, "conversationId" | "env">;
export type NotebookResult = { message: string; details: JsonObject };
export type NotebookExecute = (
	request: NotebookRequest,
	api: ToolExecutionApi,
	context: Context,
) => Promise<NotebookResult>;

const discovery = obj({});
export const notebookContract = {
	name: "notebook",
	usage: "tools.notebook()",
	description: NOTEBOOK_DESCRIPTION,
	parameters: union([discovery, privateActions, namedActions]),
};
const PSYCHOSCRIPT_NOTEBOOK_USAGE = `Private notebook session:
status query?:string→live bindings (resident/offloaded)/active cells
list query?:string→profiles/isolated candidates
checkpoint→trim cold large bindings to storage + durable snapshot
save name:string→durable profile snapshot (candidate-* reserved)
load name:string→REPLACE live bindings from profile or candidate-*; conversation store unchanged
pin names:string[]→protect bindings from release/prune (no hooks or custom checkpoint helpers; supported bindings snapshot automatically)
unpin names:string[]→remove release/prune protection; keep live bindings
release names:string[]→clear and unload unpinned bindings
prune query:string→clear and unload unpinned glob matches
restart→restore last durable checkpoint; later unsaved changes LOST
diagnostics→runtime health, resident/offloaded counts, blob stats
reset→discard session bindings and stored values; named profiles survive
query: case-insensitive * and ? globs. Lifecycle changes/save/checkpoint→IDLE cells
Normal cells share bindings/closures/classes/TypedArrays; cold large bindings offload to storage and fault back on access. Isolated cells→checkpoint copy→saved candidate; live state unchanged UNTIL explicit candidate load REPLACES live session`;

const usage = `Native {"input":"<JSON action object>"} e.g. {"input":"{\\"action\\":\\"books\\"}"}. Inside exec: tools.notebook({action,...}) ONLY status(no query), list, diagnostics
Named notebooks (native, idle only): private kernels, revisions shared in this Git worktree
books→list notebooks
open name:string revision?:string→open or create; specify a revision from history to recover. No cell replay
history→revisions, conflict candidates and unpublished drafts
cells start?:number→page from cell 1 or start
cell number:number→source and output preview
edit number:number source:string→append an unexecuted revision. To rerun, send ONLY // notebook:run 1 to exec (replace 1 with the desired cell number). Appends a result; side effects repeat
Completed cells journal source/output, NOT bindings. checkpoint→publish cells + supported state; stale saves become separate candidates. Live-only values do not survive reopen
fork name:string→save a separate copy; stay in the original
refresh→reopen latest published state; close→return to private session
open/refresh/close refuse dirty work. Checkpoint or fork first; discard:true leaves live-only values behind. No profiles, hooks or isolated cells in named notebooks. Keep reusable helpers in ordinary files

${PSYCHOSCRIPT_NOTEBOOK_USAGE}`;

export function prepareNotebookInput(argument: unknown) {
	if (argument === undefined) return {};
	let input = argument;
	if (typeof argument === "string") {
		try {
			input = JSON.parse(argument);
		} catch (cause) {
			throw new Error(
				"Invalid notebook arguments; use a structured request or valid JSON",
				{ cause },
			);
		}
		if (input === null || typeof input !== "object")
			throw new Error(
				"Invalid notebook arguments; use a structured request or JSON object or array",
			);
	}
	if (input !== null && typeof input === "object" && !Array.isArray(input))
		return input;
	throw new Error(
		"Invalid notebook action; call tools.notebook() to list controls",
	);
}

function isPrivate(input: unknown): input is PrivateNotebookRequest {
	return checkValue(privateActions, input) === undefined;
}
function isNamed(input: unknown): input is NamedNotebookRequest {
	return checkValue(namedActions, input) === undefined;
}
function parseNotebookRequest(
	input: unknown,
	discoveryCall: string,
): NotebookRequest {
	if (isNamed(input)) return input;
	if (!isPrivate(input))
		throw new Error(
			"Invalid notebook action; call " + discoveryCall + " to list controls",
		);
	if (input.action === "pin") assertPsychoscriptPin(input);
	return normalizeNotebookRequest(input);
}

export async function notebookControl(
	input: unknown,
	nested: boolean,
	execute: (request: NotebookRequest) => Promise<NotebookResult>,
): Promise<NotebookResult> {
	if (input === undefined || checkValue(discovery, input) === undefined)
		return { message: usage, details: { action: "discovery" } };
	const request = parseNotebookRequest(
		input,
		nested ? "tools.notebook()" : "notebook({})",
	);
	if (nested) {
		const retry = retryAfterExec(request);
		if (retry) return retry;
	}
	return execute(request);
}

export function defineNotebookTool(execute: NotebookExecute) {
	return defineTool({
		name: "notebook",
		direct: true,
		callers: ["model"],
		description: NOTEBOOK_DESCRIPTION,
		parameters: obj({ input: opt(described(nullable(str()), NOTEBOOK_INPUT)) }),
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		executionMode: "sequential",
		async execute(args, api, context) {
			const action = parseNotebookInput(args.input);
			const result = await notebookControl(action, false, (request) =>
				execute(request, api, context),
			);
			return {
				output: [{ type: "text", text: result.message }],
				structuredOutput: result.details,
			};
		},
	});
}
