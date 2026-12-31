import { agentTool } from "@earendil-works/pi-roam/v1";
import type { HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { DiscaKind } from "./contract.ts";

/** Everyday tools kept direct in PCC. */
export const DIRECT_TOOLS = ["remember", "recall", "discord_send"] as const;

/** Situational or rare tools exposed deferred in PCC so normal turns stay lean. */
export const DEFERRED_TOOLS = [
	"brain_kickflip",
	"think_it_over",
	"disca_nap",
	"disca_dream",
	"mood",
	"emoji_drawer",
	"disca_control",
	"create_thread",
	"threads",
	"backstage_report",
] as const;

/** What the agent calls them, in every text and on every host. */
const TOOLS = [...DIRECT_TOOLS, ...DEFERRED_TOOLS] as const;
type Tool = (typeof TOOLS)[number];

/** PCC gives a plugin's tools plain names, but only when they are registered under the plugin's own. */
export const registered = (name: string) => agentTool(DiscaKind.name, name);
export const isTool = (name: string, tool: Tool) =>
	name === tool || name === registered(tool);
export const hasTool = (tools: readonly { name: string }[], tool: Tool) =>
	tools.some(({ name }) => isTool(name, tool));

/** Whether Comms already supplies a tool (`notes`, `history`, `new_context`) in this session. */
export const hasCommsTool = (
	tools: readonly { name: string }[],
	tool: "notes" | "history" | "new_context",
) =>
	tools.some(
		({ name }) =>
			name === tool || name === `howaboua__comms__settings__${tool}`,
	);

/** Without PCC the model calls them directly, so the plain name is the registered one. */
export function forPcc(tool: HarnessTool): HarnessTool {
	const { direct: _direct, ...rest } = tool as HarnessTool & { direct?: true };
	return { ...rest, name: registered(tool.name) } as HarnessTool;
}
