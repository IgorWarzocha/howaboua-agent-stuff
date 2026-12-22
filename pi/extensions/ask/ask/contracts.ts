import type { Prompt } from "../src/shared/prompts.js";
import {
	arr,
	bool,
	obj,
	oneOf,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-schema";

const ASK_DELIVERIES = ["wait", "steer"] as const;

const ChoiceSchema = obj(
	{
		label: str(),
		description: opt(str()),
	},
	{ open: true },
);

export const PromptSchema = obj(
	{
		title: str(),
		body: opt(str()),
		multiple: opt(bool()),
		choices: opt(arr(ChoiceSchema)),
	},
	{ open: true },
);

export const AskParameters = obj(
	{
		handoff: opt(bool()),
		prompts: opt(arr(PromptSchema)),
		delivery: opt({ ...oneOf(ASK_DELIVERIES), type: "string" }),
	},
	{ open: true },
);

export const AnswerFields = {
	selections: opt(arr(str())),
	other: opt(str()),
	comment: opt(str()),
};

export type PromptChoice = Static<typeof ChoiceSchema>;

export interface AskPrompt extends Prompt {
	id: string;
}

export interface PendingAsk {
	id: string;
	prompts: AskPrompt[];
}

export interface AskResponse {
	id: string;
	selections: string[];
	comment?: string;
}

export interface PromptState {
	selections: string[];
	customText: string;
	customEnabled: boolean;
	comment: string;
}
