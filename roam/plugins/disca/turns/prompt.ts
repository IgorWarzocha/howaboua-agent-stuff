import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	GenerationTask,
	hook,
	type PromptSection,
	section,
} from "@earendil-works/pi-roam/v1/worker";
import { DreamMind, ThreadMind } from "../memory/home.ts";

type Read = Parameters<PromptSection["render"]>[0]["read"];

// A fork can replay its parent's system entries before the section removal patch.
// Filter those entries as well as new renders. Thread and dream markers reset on fork.
export function residentPrompt(
	parts: readonly PromptSection[],
	isMain: (id: ConversationId) => boolean,
	paired: () => boolean,
) {
	async function resident(id: ConversationId, read: Read, ctx: Context) {
		return (
			isMain(id) ||
			!!(await read.snapshot(ThreadMind, id, ctx))?.main ||
			!!(await read.snapshot(DreamMind, id, ctx))?.dream
		);
	}
	const local = new Set(["who_you_are"]);
	const prompt = parts.map((part) => {
		if (part.key === "disca_rules") return part;
		local.add(part.key);
		return section(part.key, async (input, ctx) =>
			(await resident(input.conversationId, input.read, ctx))
				? part.render(input, ctx)
				: undefined,
		);
	});
	const filter = hook(GenerationTask, {
		async beforeRequest({ messages }, api, ctx) {
			const id = api.conversationId;
			const own = await resident(id, api, ctx);
			const omit = own ? new Set<string>() : local;
			if (own) {
				if (!isMain(id) || !paired()) {
					omit.add("who_you_are");
					omit.add("disca_pages");
				} else omit.add("disca_identity");
				if (
					messages.some(
						(m) =>
							m.role === "system" &&
							(m.sections?.["who_you_are"] ||
								m.sections?.["disca_identity"] ||
								m.sections?.["disca_pages"]),
					)
				)
					omit.add("identity");
			}
			return {
				messages: messages.map((message) => {
					if (message.role !== "system" || !message.sections) return message;
					const sections = { ...message.sections };
					for (const key of omit) delete sections[key];
					return { ...message, sections };
				}),
			};
		},
	});
	return { prompt, filter };
}
