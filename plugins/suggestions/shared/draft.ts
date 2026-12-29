interface Reply {
	readonly stopReason: string;
	readonly content: readonly { type: string; text?: string }[];
}

/** The draft in a model's reply, `""` when there is none to show. */
export function draftOf({ content, stopReason }: Reply): string {
	if (stopReason !== "stop" || content.some(({ type }) => type === "toolCall"))
		return "";
	const text =
		content
			.findLast(({ text, type }) => type === "text" && text?.trim())
			?.text?.trim()
			.replace(/\s+/gu, " ") ?? "";
	return /\p{Cc}/u.test(text) ? "" : text;
}
