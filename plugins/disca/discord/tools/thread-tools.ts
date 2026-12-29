import {
	arr,
	type Context,
	described,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { JsonObject } from "../contracts.ts";
import { requestIdForCurrentTool } from "../../turns/origin.ts";
import {
	isDiscordArchiveCursor,
	type DiscordThreadListing,
} from "../threads/thread-listing.ts";

const HANDLE = /^m[1-9][0-9]*$/u;
const SNOWFLAKE = /^[1-9][0-9]{0,19}$/u;
const handle = str({ max: 22 });
const create = obj({
	name: str({ min: 1, max: 100 }),
	start_on: described(handle, "mN message handle"),
	opening: described(
		str({ min: 1, max: 2000 }),
		"Your first public reply in the thread",
	),
	bring: opt(
		described(
			arr(handle, { max: 12 }),
			"Other same-room message handles to carry as context",
		),
	),
});

export type CreateThreadInput = Static<typeof create>;
export type InspectThreadsInput =
	| ({ action: "list" } & DiscordThreadListing)
	| { action: "read"; thread: string; before?: string };

export interface ThreadToolPort {
	create(
		requestId: string,
		taskId: string,
		input: CreateThreadInput,
		signal?: AbortSignal,
	): Promise<{ threadId: string; openerId: string }>;
	inspect(
		requestId: string,
		input: InspectThreadsInput,
		signal?: AbortSignal,
	): Promise<JsonObject>;
}

async function requireToolRequestId(api: ToolExecutionApi, context: Context) {
	const requestId = await requestIdForCurrentTool(api, context);
	context.abortSignal?.throwIfAborted();
	if (!requestId)
		throw new Error("Thread actions require the current Discord room turn.");
	return requestId;
}

export function createThreadTools(port: ThreadToolPort) {
	const open = defineTool({
		name: "create_thread",
		direct: true,
		scope: "main",
		description:
			"Move a topic into a public Discord thread: starts it on a message in this room and posts your opener there",
		parameters: create,
		structuredOutputSchema: obj({ threadId: str(), openerId: str() }),
		replay: "unsafe",
		async execute(input, api, context) {
			if (!input.name.trim() || !input.opening.trim())
				throw new Error("Supply a thread name and a nonblank opening message.");
			const handles = [input.start_on, ...(input.bring ?? [])];
			if (
				!handles.every((value) => HANDLE.test(value)) ||
				new Set(input.bring).size !== (input.bring?.length ?? 0)
			)
				throw new Error("Use mN message handles, each once.");
			const result = await port.create(
				await requireToolRequestId(api, context),
				String(api.taskId),
				input,
				context.abortSignal,
			);
			return {
				structuredOutput: result,
				output: [
					{
						type: "text",
						text: `Thread ${result.threadId}, opener ${result.openerId} confirmed.`,
					},
				],
			};
		},
	});
	const inspect = defineTool({
		name: "threads",
		direct: true,
		scope: "main",
		description:
			"List this room’s threads you’re in, or read what was posted there",
		parameters: obj({
			action: oneOf("list", "read"),
			scope: opt(
				described(oneOf("active", "archived"), "List only, defaults to active"),
			),
			thread: opt(
				described(
					str({ max: 20 }),
					"Thread ID from list, required for read only",
				),
			),
			before: opt(
				described(
					str({ max: 40 }),
					"Previous page’s next value for the same query",
				),
			),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		async execute({ action, scope, thread, before }, api, context) {
			const page = before === undefined ? {} : { before };
			if (
				before !== undefined &&
				!(action === "list" && scope === "archived"
					? isDiscordArchiveCursor(before)
					: SNOWFLAKE.test(before))
			) {
				throw new Error(
					"Pass the next value from a page of the same action and scope as before.",
				);
			}
			let input: InspectThreadsInput;
			if (action === "read") {
				if (!thread || !SNOWFLAKE.test(thread))
					throw new Error("Supply a thread ID from threads list.");
				if (scope !== undefined) throw new Error("Use scope with list only.");
				input = { action, thread, ...page };
			} else {
				if (thread !== undefined)
					throw new Error("Use read to inspect a particular thread.");
				input = { action, scope: scope ?? "active", ...page };
			}
			const result = await port.inspect(
				await requireToolRequestId(api, context),
				input,
				context.abortSignal,
			);
			return {
				structuredOutput: result,
				output: [{ type: "text", text: JSON.stringify(result) }],
			};
		},
	});
	return [open, inspect];
}
