import { described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { HubCalls } from "../hub.ts";
import { About, BotName, Why } from "../contract.ts";
import { IDEA_WHY, LEAVE_CHAT, READ_CHAT, SUGGEST_BOT } from "../tool-copy.ts";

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

export const suggestTool = (hub: HubCalls): HarnessTool =>
	defineTool({
		name: "suggest_bot",
		direct: true,
		scope: "main",
		description: SUGGEST_BOT,
		parameters: obj({
			name: BotName,
			good_for: About,
			why: described(Why, IDEA_WHY),
		}),
		structuredOutputSchema: str(),
		async execute({ name, good_for: about, why }, _api, context) {
			await hub.suggest({ name, about, why }, context);
			return said("In their Inbox. You'll read here what they decide");
		},
	});
