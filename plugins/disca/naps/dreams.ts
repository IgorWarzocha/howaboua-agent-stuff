import { obj, str, type Context } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	type Conversation,
	type Harness,
} from "@earendil-works/pi-roam/v1/worker";
import type { AgentSettings, DiscaPages } from "../contract.ts";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { dreamTitle } from "../dream-title.ts";
import { NapState } from "./state.ts";
import { DreamMind } from "../memory/home.ts";
import { hasPages } from "../pages.ts";
import { discaPlugin } from "../plugin.ts";
import { sideAgent } from "../turns/side-agent.ts";

const DreamInput = discaPlugin.entry<never>("dream");
const DreamAnchor = discaPlugin.entry<{ spell: string }>("dream-anchor");

type Home = {
	files: readonly string[] | undefined;
	wakeWordsFile: string;
	pages: DiscaPages;
};

function dreamPrompt({ files, wakeWordsFile, pages }: Home) {
	const creation =
		"2. Write one playful, self-contained Markdown dream starting with a # title. Save it with disca_dream({markdown}). People with access to this session can read it in Vault. Keep private details and the journal out. No file copies or posts.";
	if (hasPages(pages)) {
		return [
			"You are dreaming while napping. You are disconnected from Discord, so nothing you write here posts to any room.",
			"",
			"Do two light things, without writing an activity log, diary, or dream report:",
			"",
			"1. Look back over this session only. Leave old conversations and unrelated pages alone. Use `pi__markdown_documents__document__read` and `edit`/`write` on your Roam Pages:",
			`- Read Identity (\`${pages.identity}\`) as it stands now. What did you catch yourself caring about, doing differently or changing your mind about today? If the page misses it, write it there in your own voice. Rewrite or remove a line you've outgrown. If it still rings true and nothing's missing, leave it be.`,
			`- Update Members (\`${pages.members}\`) in place if how you understand someone shifted today.`,
			`- Use Curious (\`${pages.curious}\`) when an oddity, recurring thread, or open question caught your interest today, and Emoji (\`${pages.emoji}\`) for server emoji notes.`,
			`- Keep Wake Words (\`${pages.wakeWords}\`) for ways people call on you, not topics or running jokes. Prune stale entries if needed.`,
			`- Note operating habits, harness friction or improvement ideas in Working Rules (\`${pages.workingRules}\`), and drop anything already solved. Hard Rules are owner-locked in Settings and cannot be edited by you.`,
			"- Notes saved with remember stay in this dream and do not carry back when you wake, so make lasting edits in the Pages themselves.",
			"- Never edit harness or codebase files: stay out of source code, configs, scripts, tests, AGENTS.md, .env, and .disca/discord.sqlite.",
			"",
			creation,
		].join("\n");
	}
	if (!files)
		return (
			"You are dreaming while napping, disconnected from Discord. Look back over this session only. You have no working folder.\n" +
			creation
		);
	const self = files.at(-1);
	const rules = files.slice(0, -1);
	return [
		"You are dreaming while napping. You are disconnected from Discord, so nothing you write here posts to any room.",
		"",
		"Do two light things, without writing an activity log, diary, or dream report:",
		"",
		"1. Look back over this session only. Leave old conversations and unrelated pages alone.",
		...(self
			? [
					`- Read ${self} as it stands now. What did you catch yourself caring about, doing differently or changing your mind about today? If the page misses it, write it there in your own voice. Rewrite or remove a line you've outgrown. If it still rings true and nothing's missing, leave it be.`,
				]
			: []),
		"- Update a page in vault/members/ in place if how you understand someone shifted today.",
		"- Use vault/curious/ when an oddity, recurring thread, or open question caught your interest today, and link any new page in vault/curious/index.md.",
		`- Keep ${wakeWordsFile} for ways people call on you, not topics or running jokes. Prune stale entries if needed.`,
		"- Note real harness friction or improvement ideas in TODO.md, and drop anything already solved.",
		"- Notes saved with remember stay in this dream and do not carry back when you wake, so make lasting edits in the files themselves.",
		`- Never edit harness or codebase files: stay out of source code, configs, scripts, tests, AGENTS.md${rules.length ? ", and " + rules.join(", ") : ""}.`,
		"",
		creation,
		"",
		"3. If this folder is a Git repository, commit your edits cleanly.",
		`- Commit only your own changes. If a file already had edits, stage only your hunks. Leave them unstaged if you can't separate them.`,
		"- Never run git add -A or git add ., never amend, and never touch .env, .disca/, or unrelated dirty files.",
		"- If you changed no files, finish quietly.",
	].join("\n");
}

/** One dream per nap, in a fork of the conversation. Only a successful document save flags the next wake. */
export async function dream(
	harness: Harness,
	conversation: Conversation,
	spell: string,
	home: Home,
	side: AgentSettings["side"],
	context: Context,
) {
	const at = await conversation.commit(
		async (tx) =>
			(await tx.latestEntryId(conversation.id)) ??
			(await tx.appendEntry(DreamAnchor, conversation.id, { data: { spell } }))
				.id,
		context,
	);
	const agent = await harness.snapshot(AgentDoc, conversation.id, context);
	const fork = await conversation.fork(
		at,
		{
			ownership: { kind: "ownerless" },
			agent: sideAgent(side, agent),
			init: async (tx, id) => {
				const mind = await tx.doc(DreamMind, id);
				mind.dream = true;
				mind.page = { main: conversation.id, spell };
			},
		},
		context,
	);
	const submission = await fork.submit(
		{
			type: "input",
			content: dreamPrompt(home),
			entry: { kind: DreamInput.kind },
			requestId: "disca:dream:" + spell,
			whenBusy: "reject",
		},
		context,
	);
	const settled = await submission.wait(context);
	return { conversation: fork.id, status: settled.status };
}

export function dreamTool(
	save: (spell: string, markdown: string, context: Context) => Promise<string>,
) {
	return defineTool({
		name: "disca_dream",
		direct: true,
		scope: "main",
		description:
			"Save one Markdown dream to this session’s Vault during a nap. First save wins.",
		parameters: obj({ markdown: str({ min: 1, max: 128000 }) }),
		structuredOutputSchema: obj({ document: str() }),
		async execute({ markdown }, api, context) {
			const page = (await api.snapshot(DreamMind, api.conversationId, context))
				?.page;
			if (!page) throw new Error("Only available in a dream.");
			const document =
				page.saved ?? (await save(page.spell, markdown, context));
			await api.commit(async (tx) => {
				const current = (await tx.doc(DreamMind, api.conversationId)).page;
				if (!current || current.saved) return;
				current.saved = document;
				const state = await tx.doc(NapState, page.main);
				(state.pendingDreams ??= []).push({
					document,
					title: dreamTitle(markdown) || "Untitled dream",
				});
			}, context);
			return {
				output: [{ type: "text", text: "Saved." }],
				structuredOutput: { document },
			};
		},
	});
}
