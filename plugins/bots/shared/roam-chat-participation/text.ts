// Pure transcript text and addressing helpers shared by Bots and Guests.
import { drawnInput } from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";

/** What a chat's own agent is called among other participants there. */
export const AGENT = "Pi";

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `text` addresses `name` (default `@Name`). */
export const namesIn = (text: string, name: string, at = "@") =>
	new RegExp(
		`(^|[^\\p{L}\\p{N}_])${at}${escaped(name)}(?![\\p{L}\\p{N}_])`,
		"iu",
	).test(text);

export const cut = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}… (cut)` : text;

export type ContentPart = { readonly type: string; readonly text?: string };

export function textOf(content: unknown) {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	return (content as readonly ContentPart[])
		.flatMap((part) =>
			part.type === "text"
				? [part.text ?? ""]
				: part.type === "image"
					? ["[image]"]
					: [],
		)
		.join("\n")
		.trim();
}

/** The assistant answer that ended a turn. */
export function finalAnswer(entry: EntryRecord) {
	if (!AssistantEntry.is(entry)) return;
	const message = entry.model?.[0];
	if (message?.role !== "assistant" || message.stopReason === "toolUse") return;
	if (message.stopReason !== "stop" && message.stopReason !== "length") return;
	return textOf(message.content);
}

/** Said without calling the chat's own agent, so what it does next has another reason. */
export const isAside = (entry: EntryRecord) =>
	!!(drawnInput(entry)?.data as { aside?: boolean } | null | undefined)?.aside;
