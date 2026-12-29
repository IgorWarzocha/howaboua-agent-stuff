import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	type Conversation,
	type Harness,
} from "@earendil-works/pi-roam/v1/worker";
import type { AgentSettings, DiscaPages } from "../contract.ts";
import { DreamMind } from "../memory/home.ts";
import { hasPages } from "../pages.ts";
import { discaPlugin } from "../plugin.ts";
import { sideAgent } from "../turns/side-agent.ts";

const DreamInput = discaPlugin.entry<never>("dream");
const DreamAnchor = discaPlugin.entry<{ spell: string }>("dream-anchor");

type Home = {
	files: readonly string[];
	wakeWordsFile: string;
	pages: DiscaPages;
};

function dreamPrompt({ files, wakeWordsFile, pages }: Home) {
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
			"2. Actually dream into .disca/dreams/.",
			"- Leave something weird, abstract, light, and funny riffing off the day for your waking self to find.",
			"- Any format you feel like works: a short markdown piece, an interactive HTML/JS mini-game or toy, an SVG, an image, or a video.",
			"- Copy any generated image from its returned path into .disca/dreams/ with a fitting filename so you can find it when you wake.",
			"- Create .disca/dreams/ if it does not exist yet.",
		].join("\n");
	}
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
		"2. Actually dream into vault/dreams/.",
		"- Leave something weird, abstract, light, and funny riffing off the day for your waking self to find.",
		"- Any format you feel like works: a short markdown piece, an interactive HTML/JS mini-game or toy, an SVG, an image, or a video.",
		"- Copy any generated image from its returned path into vault/dreams/ with a fitting filename so you can find it when you wake.",
		"- Create vault/dreams/ if it does not exist yet.",
		"",
		"3. If this folder is a Git repository, commit your edits cleanly.",
		`- Commit only your own changes. If a file already had edits, stage only your hunks. Leave them unstaged if you can't separate them.`,
		"- Never run git add -A or git add ., never amend, and never touch .env, .disca/, or unrelated dirty files.",
		"- If you changed no files, finish quietly.",
	].join("\n");
}

/** One dream per nap, in a fork of the conversation. What happens in it never enters the waking one. */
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
				(await tx.doc(DreamMind, id)).dream = true;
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
