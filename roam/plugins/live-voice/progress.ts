import { AssistantEntry, type Context } from "@earendil-works/pi-roam/v1";
import {
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type {
	Conversation,
	EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import type { VoiceSession } from "./provider.ts";
import { renderPiSteer } from "./shared/openai/prompts.ts";

function backgroundUpdate(entry: EntryRecord) {
	const message = entry.model?.[0];
	if (AssistantEntry.is(entry)) {
		// Only a tool boundary proves this is progress. Task delivery owns final answers.
		if (message?.role !== "assistant" || message.stopReason !== "toolUse")
			return;
		const text = message.content
			.flatMap((part) => (part.type === "text" ? [part.text] : []))
			.join("\n")
			.trim();
		if (text) return "Pi progress, background only:\n" + text;
	} else if (
		entry.kind === INPUT_ENTRY &&
		inputAuthor(entry)?.kind === "person" &&
		message?.role === "user" &&
		Array.isArray(message.content)
	) {
		const text = saidParts(message.content, entry)
			.map((part) => (part.type === "text" ? part.text : ""))
			.join("");
		if (!text.startsWith("<realtime_delegation>")) return renderPiSteer(text);
	}
}

export async function followVoiceProgress(
	target: Conversation,
	ctx: Context,
	active: () => VoiceSession | undefined,
): Promise<() => void> {
	const watch = await target.watch(ctx);
	// The initial window is history. Later frames may fold several commits or drop old entries.
	let latest = watch.value.entries.at(-1)?.id;
	watch.start(async (frame) => {
		if (frame.kind !== "value" || frame.value.entries.at(-1)?.id === latest)
			return;
		for (const entry of frame.value.entries) {
			if (latest !== undefined && entry.id <= latest) continue;
			latest = entry.id;
			const text = backgroundUpdate(entry);
			if (text) active()?.background?.(text);
		}
	});
	return () => {
		void watch.stop();
	};
}
