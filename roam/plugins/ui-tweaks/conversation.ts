import { Composer } from "@earendil-works/elanor-react";
import { checkValue, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect } from "react";

export type Conversation = {
	session: SessionId;
	conversation: ConversationKey;
};

export function sessionAt(target: Element) {
	return (
		target
			.closest("[data-coding-session]")
			?.getAttribute("data-coding-session") ??
		target
			.closest("[data-transcript-session]")
			?.getAttribute("data-transcript-session")
	);
}

// A menu can open on an unfocused pane. Never guess the main conversation.
export function conversationAt(target: Element): Conversation | undefined {
	const session = sessionAt(target);
	const conversation = target
		.closest("[data-transcript]")
		?.getAttribute("data-transcript");
	if (
		!session ||
		checkValue(SessionId, session) ||
		!conversation ||
		checkValue(ConversationKey, conversation)
	)
		return;
	return {
		session: session as SessionId,
		conversation: conversation as ConversationKey,
	};
}

type Writer = Conversation & { quote: (text: string) => void };
const writers = new Set<Writer>();

// The public composer slot only mounts where the person can write. Nothing
// is drawn, and the host owns the draft, existing chips, focus and undo.
export function QuoteTarget({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	const actions = Composer.useActions();
	const { disabled, readOnly } = Composer.useStatus();
	useLayoutEffect(() => {
		if (!session || !conversation || disabled || readOnly) return;
		const writer: Writer = {
			session,
			conversation,
			quote(text) {
				// Append, rather than replacing a selection left in the draft.
				actions.insert(text, { at: "end", startLine: true });
				actions.focus({ at: "caret" });
			},
		};
		writers.add(writer);
		return () => {
			writers.delete(writer);
		};
	}, [session, conversation, disabled, readOnly, actions]);
	return null;
}

function sideTranscript(target: Element) {
	const side = target.closest("[data-coding-view]");
	const session = side?.closest("[data-coding-session]");
	if (!side || !session) return;
	const chosen = side
		.querySelector("[data-pane-conversation]")
		?.getAttribute("data-pane-conversation");
	if (chosen)
		return session.querySelector(
			'[data-transcript="' + CSS.escape(chosen) + '"]',
		);
	// Documents, file previews and terminals belong to the session. Other
	// views (e.g. Steps) may show a subagent without identifying its chat.
	if (
		target.closest(
			"[data-markdown-documents-view], [data-markdown-documents-editing], [data-files-file], [data-terminal-screen]",
		)
	)
		return session.querySelector(
			'[data-pane-body][data-pane="transcript"] [data-transcript]',
		);
	return;
}

export function quoteAt(target: Element, text: string, code: boolean) {
	const transcript =
		target.closest("[data-transcript]") ?? sideTranscript(target);
	if (!transcript?.getClientRects().length) return;
	const at = conversationAt(transcript);
	if (!at) return;
	const matches = Array.from(writers).filter(
		(writer) =>
			writer.session === at.session && writer.conversation === at.conversation,
	);
	const writer = matches.length === 1 ? matches[0] : undefined;
	if (!writer) return;
	return () => {
		if (!writers.has(writer)) return;
		let body = text.trim();
		if (code) {
			// A snippet may itself contain a Markdown fence.
			let length = 3;
			for (const run of text.matchAll(/`+/g))
				length = Math.max(length, run[0].length + 1);
			const fence = "`".repeat(length);
			body = fence + "\n" + text.replace(/\n$/, "") + "\n" + fence;
		}
		writer.quote(
			body
				.split("\n")
				.map((line) => (line ? "> " + line : ">"))
				.join("\n") + "\n\n",
		);
	};
}
