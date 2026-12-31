import type { Context } from "@earendil-works/pi-roam/v1";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { Line } from "../contract.ts";
import {
	page as sharedPage,
	type PageParser,
} from "../shared/roam-chat-participation/pages.ts";
import type { ChatAgent } from "../shared/roam-resident/resident.ts";
import { lineOf, type Spoken, spoken } from "./spoken.ts";

export const guestParser: PageParser<Line, Spoken> = {
	spoken,
	lineOf,
	// Quiet guest lines are for people only and omitted from agent tag context.
	beforeFilter: ({ quiet }) => !quiet,
};

export const page = (
	conversation: Conversation,
	before: number | undefined,
	agent: ChatAgent | undefined,
	context: Context,
) => sharedPage(conversation, before, agent, guestParser, context);
