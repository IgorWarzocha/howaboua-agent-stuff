import { createHash } from "node:crypto";
import { obj, str } from "@earendil-works/pi-roam/v1";
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { notesHome } from "../memory/home.ts";
import { NoteText, saveNote } from "../memory/notes.ts";
import { discordlessRun } from "./run.ts";
import { NapSpell, NapState, napToolName, windowOf } from "./state.ts";

export const digest = (text: string) =>
	createHash("sha256").update(text).digest("hex");
export const localTime = (at: number, timeZone: string) =>
	new Intl.DateTimeFormat("en-GB", {
		timeZone,
		dateStyle: "long",
		timeStyle: "short",
	}).format(at);
export const journalPath = (at: number, timeZone: string) =>
	`/notes/nap/${new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(at)}-${crypto.randomUUID()}.md`;

/** One page per thread. Each time it goes quiet the next part is added. */
export const threadPath = (name: string, channelId: string) =>
	`/notes/threads/${
		name
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-|-$/gu, "")
			.slice(0, 40) || "thread"
	}-${channelId.slice(-6)}.md`;

/** Only the private housekeeping turn can write its journal. */
export const napTool = (timeZone: () => string) =>
	defineTool({
		name: napToolName,
		direct: true,
		scope: "main",
		description:
			"Save a private journal entry and finish housekeeping. Only works during private housekeeping",
		parameters: obj({ content: str({ min: 1, max: 16_000 }) }),
		structuredOutputSchema: obj({ path: str() }),
		async execute({ content }, api, context) {
			const text = content.trim();
			if (!text) throw new Error("Nap journal content is empty");
			const path = await api.commit(async (tx) => {
				const id = api.conversationId;
				const { active, journal } = await tx.doc(NapState, id);
				const { run } = await tx.doc(LiveDoc, id);
				if (
					!active ||
					!journal ||
					!discordlessRun(run?.inputs, active.input) ||
					(await windowOf(tx, id)) !== active.window
				)
					throw new Error(
						"disca_nap is available only during its private housekeeping",
					);
				const spell = await tx.doc(NapSpell, id, active.spellId, null);
				const home = await notesHome(tx, id);
				if (!spell.save) {
					const at = api.now();
					// Not a checkpoint: a journal of the day must not count as notes for the turn in progress.
					await saveNote(
						tx,
						id,
						api.taskId,
						journal.path,
						(before) =>
							`${before}${before ? "\n" : ""}## ${localTime(at, timeZone())} (${timeZone()})\n\n${text}\n`,
						at,
						false,
					);
					spell.save = {
						task: api.taskId,
						sha256: digest(
							(await tx.doc(NoteText, home, journal.path, null)).text,
						),
						text,
					};
				}
				return journal.path;
			}, context);
			return {
				output: [
					{
						type: "text",
						text: "Saved. Finish with a short line, nobody else reads it.",
					},
				],
				structuredOutput: { path },
			};
		},
	});
