// Messages for the agent that no tool call is waiting for.
import type { LlmContent } from "@earendil-works/pi-mcp";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const NOTICE = "mcp-notice";

/** Reaches a working agent between its steps, and wakes an idle one. */
export function notifyAgent(
	pi: ExtensionAPI,
	content: string | LlmContent[],
): void {
	pi.sendMessage(
		{ customType: NOTICE, content, display: true },
		{ deliverAs: "steer", triggerTurn: true },
	);
}
