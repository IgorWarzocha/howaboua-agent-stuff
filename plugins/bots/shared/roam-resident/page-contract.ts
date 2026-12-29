import {
	obj,
	oneOf,
	plugin,
	SessionId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";

export const botPage = {
	identity: "me",
	members: "people",
	workingRules: "workingRules",
	curious: "curious",
} as const;
export type SharedPage = keyof typeof botPage;
export const pageDescriptions = {
	identity: "How the bot introduces itself and what it cares about.",
	members: "Who the bot works with and how they prefer to work.",
	decisions: "What people agreed, why, and where they agreed it.",
	curious: "Questions the bot may explore when nobody is around.",
	workingRules:
		"Habits you and the bot can change together, within your hard rules.",
};
export type ResidentPages = Record<SharedPage, DocumentId>;
export const AdoptPage = obj({
	session: SessionId,
	page: oneOf("identity", "members", "workingRules", "curious"),
	expected: DocumentId,
	replacement: DocumentId,
});
export type AdoptPage = Static<typeof AdoptPage>;

type CurrentPages = () => ResidentPages | undefined;
export const BotPages = plugin("howaboua.bots").registry<
	CurrentPages,
	CurrentPages
>("resident-pages", { version: 1 });
