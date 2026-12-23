import {
	type ConversationId,
	type ExecutionEnv,
	GenerationTask,
	hook,
	section,
} from "@earendil-works/pi-roam/v1/worker";
import { shownText } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Context } from "@earendil-works/pi-roam/v1";
import { minuteTimestamp } from "./shared/agent-comms-core/timestamps.ts";
import { newestFirst, Notes } from "./memory/notes.ts";
import { hasTool } from "./tool-names.ts";

async function readFiles(
	env: ExecutionEnv,
	files: readonly string[],
	context: Context,
) {
	const texts = await Promise.all(
		files.map(async (file) => {
			const text = await env.readTextFile(file, context);
			return { file, text: text.ok ? text.value.trim() : "" };
		}),
	);
	// With none of them there the agent is nobody yet, and Roam's introduction stays.
	if (!texts.some(({ text }) => text)) return undefined;
	return texts
		.map(({ file, text }) => text || file + " is missing or empty.")
		.join("\n\n");
}

// Each section keeps what this window saw first. An edit waits for the next window,
// so changing a file never resends the prompt.
export const identitySections = (
	files: () => readonly string[],
	timeZone: () => string,
	main: (id: ConversationId) => boolean,
) => [
	section("who_you_are", async ({ agent, env, shown }, context) => {
		if (!hasTool([...agent.callable, ...agent.tools], "remember")) return;
		const kept = shownText(shown, "who_you_are");
		if (kept !== undefined || !env || !files().length) return kept;
		return readFiles(env, files(), context);
	}),
	section("your_memory", async (input, context) => {
		if (!hasTool([...input.agent.callable, ...input.agent.tools], "remember"))
			return;
		const kept = shownText(input.shown, "your_memory");
		if (kept !== undefined) return kept;
		const notes = await input.read.snapshot(
			Notes,
			input.conversationId,
			context,
		);
		const recent = [...(notes?.files ?? [])].sort(newestFirst).slice(0, 5);
		return [
			"Keep one checkpoint per thing you’re in the middle of, with remember: what was asked, what’s decided, what’s next, what you owe people. Update it when that changes. Only notes and recall reach past a fresh window. Read skills again after one.",
			recent.length
				? "Latest notes when this window opened: " +
					recent
						.map(
							(note) =>
								note.path + " (" + minuteTimestamp(note.updatedAt) + ")",
						)
						.join(", ")
				: "No notes yet.",
		].join("\n\n");
	}),
	// The hour, not the minute: a new hour adds one line and nothing is resent.
	section("local_time", ({ conversationId }) =>
		main(conversationId) ? localHour(Date.now(), timeZone()) : undefined,
	),
];

function localHour(now: number, timeZone: string) {
	const part = new Map(
		new Intl.DateTimeFormat("en-GB", {
			timeZone,
			day: "numeric",
			month: "short",
			year: "numeric",
			hour: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(now)
			.map(({ type, value }) => [type, value]),
	);
	return `${part.get("day")} ${part.get("month")?.toLowerCase()} ${part.get("year")} ${part.get("hour")}:00 (${timeZone})`;
}

/** The files say who the agent is, so Roam’s own introduction goes. */
export const withoutIntroduction = hook(GenerationTask, {
	beforeRequest: async ({ messages }) => {
		if (
			!messages.some(
				(message) =>
					message.role === "system" && message.sections?.["who_you_are"],
			)
		)
			return;
		return {
			messages: messages.map((message) => {
				if (message.role !== "system" || !message.sections?.["identity"])
					return message;
				const { identity: _identity, ...sections } = message.sections;
				return { ...message, sections };
			}),
		};
	},
});
