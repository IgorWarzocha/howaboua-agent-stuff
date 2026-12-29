import type { Context } from "@earendil-works/pi-roam/v1";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { ChatAgent } from "../agent.ts";
import { page as sharedPage } from "../shared/roam-chat-participation/pages.ts";
import { botParser } from "./spoken.ts";

export const page = (
	conversation: Conversation,
	before: number | undefined,
	agent: ChatAgent | undefined,
	context: Context,
) => sharedPage(conversation, before, agent, botParser, context);
