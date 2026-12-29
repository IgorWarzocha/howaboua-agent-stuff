import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import { arr, lit, obj, opt, str } from "@earendil-works/pi-roam/v1";

type Native = Agent["callable"][number];

export const REPORTS =
	"Subagent reports arrive automatically, even mid-turn. Never poll.";

// Project only the cell contract. Roam keeps its own declarations for native calls.
function without(tool: Native, ...ignored: string[]) {
	const parameters: { properties?: Record<string, unknown> } = tool.parameters;
	const properties = { ...parameters.properties };
	for (const key of ignored) delete properties[key];
	return { ...parameters, properties };
}

export function agentGuidance(tool: Native): Native {
	if (tool.name === "pi__agent_to_agent__messages__send")
		return {
			...tool,
			description:
				"Steers another session’s main agent. One way, no report. A message permits one reply; a reply goes back to a session that wrote to you.",
			parameters: without(tool, "steer"),
		};
	if (!tool.name.startsWith("pi__subagents__tools__")) return tool;
	const subagent = tool.namespace
		? {
				...tool,
				namespace: {
					...tool.namespace,
					description: "Delegate when work clearly splits or when asked.",
					instructions: REPORTS,
				},
			}
		: tool;
	switch (tool.name) {
		case "pi__subagents__tools__spawn":
			return {
				...subagent,
				description:
					"Starts a reusable subagent asynchronously. Same folder unless location set; parallel edits can collide.",
				parameters: without(tool, "wait", "once", "schema"),
				structuredOutputSchema: obj({
					name: str(),
					conversation: str(),
					tools: arr(str()),
					note: opt(str()),
				}),
			};
		case "pi__subagents__tools__send":
			return {
				...subagent,
				description:
					"Steers a subagent or main at its next step. Only main can message an archived subagent, restoring it.",
				parameters: without(tool, "wait"),
				structuredOutputSchema: obj({ sent: lit(true) }),
			};
		default:
			return subagent;
	}
}
