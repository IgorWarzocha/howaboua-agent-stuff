import {
	bool,
	described,
	NAME_MAX,
	obj,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type Agent,
	type ConversationId,
	GenerationTask,
	hook,
} from "@earendil-works/pi-roam/v1/worker";
import type { SessionObjects } from "@earendil-works/pi-roam/v1/worker/harness";
import type { CellParameterProjection } from "../shared/roam-pcc/tool-presentation.ts";
import { RESUME_DESCRIPTION } from "../shared/tool-copy.ts";

export const NEW_CONTEXT_TOOL = "new_context";

export const resume = opt({ ...bool(), description: RESUME_DESCRIPTION });

export const sessionName = described(
	str({ min: 1, max: NAME_MAX }),
	"Current session title or replacement",
);

// Keep the resume option of each declaration, including older ones replayed
// across a settings change. Only the caller’s naming permission varies here.
function callerParameters(schema: object, canRename: boolean) {
	const completion =
		"properties" in schema &&
		schema.properties &&
		typeof schema.properties === "object" &&
		"resume" in schema.properties;
	return obj({
		...(canRename ? { sessionName } : {}),
		...(completion ? { resume } : {}),
	});
}

/** One installed tool serves every conversation. Project its per-caller contract
 * on the request and enforce the same rule for direct and nested calls. */
export function sessionNaming(
	here: SessionObjects["here"],
	isMain: (id: ConversationId) => boolean,
) {
	const permission = (id: ConversationId, agent: Agent) =>
		isMain(id) &&
		!agent.sections.some(({ key }) => key === "being_a_bot") &&
		agent.callable.some(({ name }) => name === "pi__things__workspace__rename")
			? withTicks(here, "rename")
			: undefined;
	return {
		permission,
		cellHelp: {
			pccParameters: (schema, id, agent) =>
				callerParameters(schema, !!permission(id, agent)),
		} satisfies CellParameterProjection,
		declaration: hook(GenerationTask, {
			async beforeRequest({ messages }, api, context) {
				const rename = permission(api.conversationId, await api.agent(context));
				return {
					messages: messages.map((message) => {
						if (
							message.role !== "system" ||
							!message.toolsAdded?.some((t) => t.name === NEW_CONTEXT_TOOL)
						)
							return message;
						return {
							...message,
							toolsAdded: message.toolsAdded.map((tool) => {
								if (tool.name !== NEW_CONTEXT_TOOL) return tool;
								return {
									...tool,
									parameters: callerParameters(tool.parameters, !!rename),
								};
							}),
						};
					}),
				};
			},
		}),
	};
}
