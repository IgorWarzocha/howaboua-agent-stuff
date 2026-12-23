import { int, obj, oneOf, opt, str, unknown } from "@earendil-works/pi-roam/v1";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	allActionHelp,
	requireAction,
} from "../shared/agent-comms-core/actions.ts";
import { buildSearchSnippets } from "../shared/agent-comms-core/note-paths.ts";
import {
	BROWSE_PAGE_LIMIT,
	MAX_READ_BYTES,
	textPage,
} from "../shared/agent-comms-core/paging.ts";
import { minuteTimestamp } from "../shared/agent-comms-core/timestamps.ts";
import { notesHome } from "./home.ts";
import {
	deleteNote,
	newestFirst,
	notePath,
	Notes,
	NoteText,
	saveNote,
} from "./notes.ts";
import { jsonResult } from "./result.ts";

const actions = {
	fields: {
		list: ["skip"],
		read: ["path", "skip"],
		search: ["query", "skip"],
		write: ["path", "content"],
		append: ["path", "content"],
		delete: ["path"],
	},
	required: {
		read: ["path"],
		search: ["query"],
		write: ["path", "content"],
		append: ["path", "content"],
		delete: ["path"],
	},
} as const;

export const remember: HarnessTool = defineTool({
	name: "remember",
	direct: true,
	// Dreams run in a fork and keep their own.
	description:
		"Your notes, kept across context windows. {}→actions+args. For chats and notes together, use recall",
	parameters: obj({
		action: opt(oneOf("list", "read", "search", "write", "append", "delete")),
		path: opt(str({ max: 4096 })),
		content: opt(str()),
		query: opt(str({ max: 500 })),
		skip: opt(int({ min: 0, max: Number.MAX_SAFE_INTEGER })),
	}),
	structuredOutputSchema: unknown(),
	execute: async (args, api, context) => {
		const action = requireAction("remember", actions, args);
		if (!action)
			return jsonResult({
				actions: allActionHelp(actions),
				rules: {
					paths:
						"Relative or /notes/<path>. Project files belong in the working folder",
					writes: "write replaces, append adds",
					paging: "next→repeat the call with skip set to it",
				},
			});
		const writer = api.conversationId;
		const skip = args.skip ?? 0;
		return api.commit(async (tx) => {
			const id = await notesHome(tx, writer);
			switch (action) {
				case "write":
				case "append": {
					const path = notePath(args.path!);
					const { note, created } = await saveNote(
						tx,
						writer,
						api.taskId,
						path,
						(text) =>
							action === "write" || !text
								? args.content!
								: text.replace(/\n?$/, "\n") + args.content!,
						api.now(),
					);
					return jsonResult({ path, bytes: note.bytes, created });
				}
				case "delete": {
					const path = notePath(args.path!);
					return jsonResult({
						path,
						deleted: await deleteNote(tx, writer, path),
					});
				}
				case "read": {
					const path = notePath(args.path!);
					const note = (await tx.doc(Notes, id)).files.find(
						(file) => file.path === path,
					);
					if (!note) throw new Error("No note at " + path);
					const { text } = await tx.doc(NoteText, id, path, null);
					const { end } = textPage(
						text,
						Math.min(skip, text.length),
						MAX_READ_BYTES,
						true,
					);
					return jsonResult({
						path,
						updated_at: minuteTimestamp(note.updatedAt),
						content: text.slice(skip, end),
						...(end < text.length ? { next: end } : {}),
					});
				}
				case "list":
				case "search": {
					const files = [...(await tx.doc(Notes, id)).files].sort(newestFirst);
					const query = args.query?.trim().toLowerCase() ?? "";
					if (action === "search" && !query)
						throw new Error("search needs a query");
					const found = [];
					for (const { path, bytes, updatedAt } of files) {
						const about = {
							path,
							bytes,
							updated_at: minuteTimestamp(updatedAt),
						};
						if (action === "list") {
							found.push(about);
							continue;
						}
						const { text } = await tx.doc(NoteText, id, path, null);
						const { match_count, snippets } = buildSearchSnippets(
							text,
							text.toLowerCase(),
							query,
						);
						if (match_count || path.toLowerCase().includes(query))
							found.push({ ...about, snippets });
					}
					const next = skip + BROWSE_PAGE_LIMIT;
					return jsonResult({
						total: found.length,
						notes: found.slice(skip, next),
						...(next < found.length ? { next } : {}),
					});
				}
			}
		}, context);
	},
});
