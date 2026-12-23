import { BROWSER_COMMAND, BROWSER_DESCRIPTION } from "./shared/tool-copy.js";
import type { defineTool as definePiTool } from "@earendil-works/pi-coding-agent";
import type {
	Static,
	obj as schemaObj,
	opt as schemaOpt,
	str as schemaStr,
} from "@earendil-works/pi-schema";
export { prepareBrowserInput } from "./shared/browser/request.js";
import {
	parseBrowserRequest,
	prepareBrowserInput,
} from "./shared/browser/request.js";
import type { BrowserRuntime } from "./browser/runtime.js";

export function createBrowserTool(
	{
		defineTool,
		obj,
		opt,
		str,
	}: {
		defineTool: typeof definePiTool;
		obj: typeof schemaObj;
		opt: typeof schemaOpt;
		str: typeof schemaStr;
	},
	runtime: BrowserRuntime,
) {
	const parameters = obj(
		{
			command: opt(str({ description: BROWSER_COMMAND })),
		},
		{ open: false },
	);
	return defineTool({
		name: "browser",
		label: "Browser",
		description: BROWSER_DESCRIPTION,
		parameters,
		prepareArguments: prepareBrowserInput,
		async execute(
			_toolCallId,
			input: Static<typeof parameters>,
			signal,
			onUpdate,
			ctx,
		) {
			const request = parseBrowserRequest(input.command);
			const result = await runtime.execute(request, {
				ownerId: ctx.sessionManager.getSessionId(),
				signal: signal ?? new AbortController().signal,
				onOperation(operation, index, total) {
					onUpdate?.({
						content: [
							{
								type: "text",
								text:
									total === 1
										? `Browser ${operation.action}`
										: `Browser ${operation.action} ${index + 1}/${total}`,
							},
						],
						details: {
							action: operation.action,
							index: index + 1,
							total,
							status: "running",
						},
					});
				},
			});
			return {
				content: [{ type: "text", text: JSON.stringify(result) }],
				details: result,
			};
		},
	});
}
