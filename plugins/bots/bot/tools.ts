import { arr, described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { HubCalls } from "../hub.ts";
import {
	About,
	BotName,
	DirectMessageReceipt,
	PeerBot,
	Why,
} from "../contract.ts";
import {
	IDEA_WHY,
	LEAVE_CHAT,
	LIST_BOTS,
	MESSAGE_BOT,
	READ_CHAT,
	SUGGEST_BOT,
} from "../tool-copy.ts";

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

export const directBotTools = (hub: HubCalls): HarnessTool[] => [
	defineTool({
		name: "list_bots",
		direct: true,
		scope: "main",
		replay: "safe",
		description: LIST_BOTS,
		parameters: obj({}),
		structuredOutputSchema: obj({ bots: arr(PeerBot) }),
		async execute(_args, _api, context) {
			const bots = await hub.bots(context);
			const text = bots.length
				? bots
						.map(
							({ name, about, session, busy }) =>
								`@${name} (${session})${about ? ` — ${about}` : ""}${busy ? " [busy]" : ""}`,
						)
						.join("\n")
				: "No reachable bots available for direct messaging right now.";
			return {
				output: [{ type: "text" as const, text }],
				structuredOutput: { bots },
			};
		},
	}),
	defineTool({
		name: "message_bot",
		direct: true,
		scope: "main",
		replay: "unsafe",
		description: MESSAGE_BOT,
		parameters: obj({
			to: described(
				str({ min: 1, max: 128 }),
				"Target bot @name, name, or session id",
			),
			message: described(str({ min: 1, max: 4_000 }), "Message to send"),
			reply_to: opt(
				described(
					str({ max: 128 }),
					"Direct message id you are replying to (if any)",
				),
			),
		}),
		structuredOutputSchema: DirectMessageReceipt,
		async execute({ to, message, reply_to }, _api, context) {
			const receipt = await hub.directMessage(
				{
					to,
					message,
					...(reply_to !== undefined ? { replyTo: reply_to } : {}),
				},
				context,
			);
			return {
				output: [
					{
						type: "text" as const,
						text: `Queued for @${receipt.to} (id ${receipt.id}, hop ${receipt.hop}/${receipt.maxHops}).`,
					},
				],
				structuredOutput: receipt,
			};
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
