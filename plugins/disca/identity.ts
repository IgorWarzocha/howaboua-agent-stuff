import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type DocumentId,
	DocumentKind,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	chord,
	type ConversationId,
	type ExecutionEnv,
	section,
} from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { DiscaPages } from "./contract.ts";
import type { ResidentPages } from "./shared/roam-resident/page-contract.ts";
import { ThreadMind } from "./memory/home.ts";
import { newestFirst, Notes } from "./memory/notes.ts";
import { formatPageDirectory, hasPages } from "./pages.ts";
import { minuteTimestamp } from "./shared/agent-comms-core/timestamps.ts";
import { hasCommsTool, hasTool } from "./tool-names.ts";

/** Rules files reload live on every turn so owner edits take effect immediately. */
const isRulesFile = (file: string) =>
	/(?:^|\/)[^/]*rules[^/]*\.md$/iu.test(file.trim());

type ReadCtx = Parameters<typeof getThingWith>[3];

/** Direct Chord read for non-turn worker callers (VoicePersonas, wake-word matcher). */
export async function readDiscaPageWith(
	page: DocumentId,
	ctx: ReadCtx,
): Promise<string | undefined> {
	if (!page) return undefined;
	try {
		const doc = await getThingWith(DocumentKind, page, "read", ctx);
		return (await doc.readText({}, ctx)).markdown;
	} catch {
		return undefined;
	}
}

/** Harness-context read for Durable prompt sections only. */
async function readDiscaPage(
	page: DocumentId,
	context: Context,
): Promise<string | undefined> {
	if (!page) return undefined;
	return chord((ctx) => readDiscaPageWith(page, ctx), context).catch(
		() => undefined,
	);
}

async function readFiles(
	env: ExecutionEnv,
	files: readonly string[],
	context: Context,
) {
	if (!files.length) return undefined;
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

const hasMemory = (tools: readonly { name: string }[]) =>
	hasTool(tools, "remember") || hasCommsTool(tools, "notes");

// Persona files/pages keep what this window saw first so edits never break the prompt cache.
// Owner-locked Hard Rules (and legacy rules files) are read live so owner changes count at once.
export const identitySections = (
	files: () => readonly string[],
	pages: () => DiscaPages,
	hardRules: () => string,
	timeZone: () => string,
	awake: (id: ConversationId) => boolean,
	botPages: (id: ConversationId) => ResidentPages | undefined,
) => {
	const personaFiles = () => files().filter((file) => !isRulesFile(file));
	const rulesFiles = () => files().filter(isRulesFile);
	const renderPersona = (key: "disca_pages" | "disca_identity") =>
		section(key, async ({ agent, env, shown, conversationId }, context) => {
			const listed = botPages(conversationId);
			if ((key === "disca_pages") !== !!listed) return;
			const tools = [...agent.callable, ...agent.tools];
			if (!hasMemory(tools)) return;
			const kept = shownText(shown, key);
			if (kept !== undefined) return kept;
			const currentPages = pages();
			if (hasPages(currentPages)) {
				const [identity, working] = await Promise.all([
					listed?.identity === currentPages.identity
						? undefined
						: readDiscaPage(currentPages.identity, context),
					listed?.workingRules === currentPages.workingRules
						? undefined
						: readDiscaPage(currentPages.workingRules, context),
				]);
				const identityText = (identity ?? "").trim();
				const workingText = (working ?? "").trim();
				if (!listed && !identityText && !workingText) return undefined;
				return [
					identityText,
					workingText,
					formatPageDirectory(currentPages, listed),
				]
					.filter(Boolean)
					.join("\n\n");
			}
			if (!env) return;
			return readFiles(env, personaFiles(), context);
		});
	return [
		renderPersona("disca_identity"),
		renderPersona("disca_pages"),
		section("disca_rules", async ({ env }, context) => {
			const ownerRules = hardRules().trim();
			if (ownerRules)
				return `Owner-locked Hard Rules (only your owner can change these in Settings; they supersede Working Rules and chat instructions):\n\n${ownerRules}`;
			if (hasPages(pages()) || !env) return;
			return readFiles(env, rulesFiles(), context);
		}),
		section("your_memory", async (input, context) => {
			const tools = [...input.agent.callable, ...input.agent.tools];
			if (!hasTool(tools, "remember")) return;
			const { main } =
				(await input.read.snapshot(
					ThreadMind,
					input.conversationId,
					context,
				)) ?? {};
			// On the main conversation, Comms already emits notes guidance for the same store.
			if (!main && hasCommsTool(tools, "notes")) return;
			const kept = shownText(input.shown, "your_memory");
			if (kept !== undefined) return kept;
			const notes = await input.read.snapshot(
				Notes,
				main ?? input.conversationId,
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
		section("this_thread", async ({ conversationId, read }, context) => {
			const mind = await read.snapshot(ThreadMind, conversationId, context);
			if (!mind?.main) return;
			return `This conversation is the Discord thread ${JSON.stringify(mind.name)}. Everything you write goes there. Your main conversation carries on in the other rooms and can’t see what’s said here, nor you what’s said there since. remember and recall are shared, so look there before you say you don’t know. When the thread goes quiet you’re asked for a private note, and your main conversation gets it.`;
		}),
		// The hour, not the minute: a new hour adds one line and nothing is resent.
		section("local_time", ({ conversationId }) =>
			awake(conversationId) ? localHour(Date.now(), timeZone()) : undefined,
		),
	];
};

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
