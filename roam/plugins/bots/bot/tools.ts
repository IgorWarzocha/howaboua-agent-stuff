import { int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { HubCalls } from "../hub.ts";
import { LEAVE_CHAT, READ_CHAT } from "../tool-copy.ts";

const said = (text: string) => ({
	output: [{ type: "text" as const, text }],
	structuredOutput: text,
});

export const botTools = (hub: HubCalls): HarnessTool[] => [
	defineTool({
		name: "read_chat",
		direct: true,
		scope: "main",
		description: READ_CHAT,
		parameters: obj({ chat: opt(str()), before: opt(int()) }),
		structuredOutputSchema: str(),
		execute: async (from, _api, context) => said(await hub.read(from, context)),
	}),
	defineTool({
		name: "leave_chat",
		direct: true,
		scope: "main",
		description: LEAVE_CHAT,
		parameters: obj({ chat: str() }),
		structuredOutputSchema: str(),
		execute: async ({ chat }, _api, context) => {
			await hub.leave(chat, context);
			return said("Left. Your final answer is still posted there");
		},
	}),
];
