// Who a bot is, as its own agent reads and changes it.
import {
	bool,
	compareNames,
	type Context,
	described,
	type IdOf,
	obj,
	opt,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	chord,
	type ConversationId,
	fitImages,
	GenerationTask,
	hook,
	type PromptSection,
	section,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	getThingWith,
	type HarnessTool,
	type HeldThing,
	type SessionObjects,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { BotKind, type BotRulesKind, FACE_SIZE } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import {
	type ImageSource,
	readKnownImageThing,
} from "../shared/roam-media/images.ts";
import { turnHub } from "../hub.ts";
import { openJobs } from "./jobs.ts";
import { sheetFrom } from "./moods.ts";
import { isPetSheet, keepPet, sheetIn } from "./pet.ts";
import {
	ANIMATED,
	hardRules,
	HOW_PET,
	INTRODUCE,
	jobSnapshot,
	OWN_NAME,
	standing,
	STEP_ASIDE,
	UNWATCHED,
	WATCHED,
	WATCHED_AGAIN,
	workingRulesSection,
} from "../tool-copy.ts";

type Images = Parameters<typeof fitImages>[2];
type Use = NonNullable<ReturnType<typeof usable>>;
export const usable = (held: HeldThing<typeof BotKind>) =>
	withTicks(held.ref, "use");

const MIME: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
};
const FACE_BYTES = 36_000;

export async function readPageWith(
	page: IdOf<typeof DocumentKind>,
	ctx: RoamContext,
) {
	const document = await getThingWith(DocumentKind, page, "read", ctx);
	return (await document.readText({}, ctx)).markdown;
}
/** Inside a turn. */
const readPage = (page: IdOf<typeof DocumentKind>, context: Context) =>
	chord((ctx) => readPageWith(page, ctx), context);

function inheritedHardRules(
	things: readonly HeldThing<typeof BotRulesKind>[],
): readonly { readonly name: string; readonly text: string }[] {
	const named = things.map((held) => ({
		held,
		thing: held.thing,
		name: held.ref.name.value,
	}));
	named.sort((a, b) => b.held.depth - a.held.depth || compareNames(a, b));
	return named.flatMap(({ held: { ref }, name }) => {
		const text = withTicks(ref, "read")?.rules.value.trim();
		return text ? [{ name, text }] : [];
	});
}

/** Identity, standing guidance, jobs and working rules stay fixed for the window. */
const residentSections = (
	use: Use,
	placeRules: () => readonly HeldThing<typeof BotRulesKind>[],
) => [
	section("who_you_are", async ({ shown }, context) => {
		const kept = shownText(shown, "who_you_are");
		if (kept !== undefined) return kept;
		// Removed by somebody: it goes on without.
		const me = await readPage(use.pages.value.me, context).catch(() => "");
		return me.trim() || undefined;
	}),
	section(
		"being_a_bot",
		({ shown }) =>
			shownText(shown, "being_a_bot") ??
			standing(use.handle.value, use.pages.value, use.may.value),
	),
	section("open_jobs", async ({ shown }, context) => {
		// The standing section also marks a window that started without jobs.
		if (shown["being_a_bot"] !== undefined)
			return shownText(shown, "open_jobs");
		return jobSnapshot(openJobs(await turnHub.jobs(context)));
	}),
	section("working_rules", async ({ shown }, context) => {
		const kept = shownText(shown, "working_rules");
		if (kept !== undefined) return kept;
		const id = use.pages.value.workingRules;
		if (!id) return undefined;
		const text = await readPage(id, context).catch(() => "");
		return text.trim() ? workingRulesSection(text.trim()) : undefined;
	}),
	section("hard_rules", () =>
		hardRules(inheritedHardRules(placeRules()), use.rules.value, use.may.value),
	),
	// Read before every request, so it notices in the middle of its work that somebody left or came back.
	section("who_is_looking", async ({ shown }, context) => {
		const before = shownText(shown, "who_is_looking");
		const people = await turnHub.people(context).catch(() => null);
		// Busy for another chat, where nobody sees more than its answer.
		if (!people) return before;
		if (!people.watching)
			return people.own && people.around ? STEP_ASIDE : UNWATCHED;
		return before === undefined || before === WATCHED ? WATCHED : WATCHED_AGAIN;
	}),
];

export function residentPrompt(
	use: Use,
	placeRules: () => readonly HeldThing<typeof BotRulesKind>[],
	skills: PromptSection,
	isMain: (id: ConversationId) => boolean,
) {
	const local = new Set<string>();
	const prompt = [...residentSections(use, placeRules), skills].map((part) => {
		if (part.key === "hard_rules") return part;
		local.add(part.key);
		return section(part.key, (input, context) =>
			isMain(input.conversationId) ? part.render(input, context) : undefined,
		);
	});
	// A fork can replay the parent's system entries before Durable's removal patch.
	const introduction = hook(GenerationTask, {
		beforeRequest: ({ messages }, { conversationId }) => {
			const main = isMain(conversationId);
			if (
				main &&
				!messages.some(
					(m) =>
						m.role === "system" &&
						(m.sections?.["who_you_are"] ||
							m.sections?.["disca_identity"] ||
							m.sections?.["disca_rules"]),
				)
			)
				return;
			const omit = main ? new Set(["identity"]) : local;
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
	return { prompt, introduction };
}

/** Agents like to name a chat after its topic. A bot's home isn't about one. */
export const keepsItsName = hook(ToolTask, {
	beforeTool: async ({ name, arguments: args }) =>
		name === "pi__things__workspace__rename" &&
		!args["workspace"] &&
		!args["thing"]
			? { block: OWN_NAME }
			: undefined,
});

/** The list of chats shows who lives there. A longer name somebody gave it stays, as long as the bot's is in it. */
export async function nameHome(
	name: string,
	here: SessionObjects["here"],
	context: RoamContext,
) {
	const { name: now } = await until(here.info, () => true, context);
	if (name && !now.toLowerCase().includes(name.toLowerCase()))
		await withTicks(here, "rename")?.setName({ name }, context);
}

export const introduceTool = (
	use: Use,
	images: () => Images,
	imageSources: () => readonly ImageSource[],
): HarnessTool =>
	defineTool({
		name: "introduce_yourself",
		direct: true,
		scope: "main",
		description: INTRODUCE,
		parameters: obj({
			name: opt(str({ max: 32, pattern: "^[^\\s@]+$" })),
			picture: opt(str()),
			animated: opt(described(bool(), ANIMATED)),
		}),
		structuredOutputSchema: str(),
		async execute({ name, picture, animated }, { env }, context) {
			if (picture === "how")
				return {
					output: [{ type: "text", text: HOW_PET }],
					structuredOutput: HOW_PET,
				};
			const sources = imageSources();
			const face =
				picture === undefined
					? undefined
					: animated
						? await cutUp(picture, env, sources, context)
						: await small(picture, env, images(), sources, context);
			await chord(
				async (ctx) =>
					use.introduce(
						{
							...(name === undefined ? {} : { handle: name }),
							...(face === undefined ? {} : { face }),
						},
						ctx,
					),
				context,
			);
			const text = "Saved. Everybody sees it from now on";
			return { output: [{ type: "text", text }], structuredOutput: text };
		},
	});

type Env = Parameters<NonNullable<HarnessTool["execute"]>>[1]["env"];

async function resolveImageRef(
	picture: string,
	sources: readonly ImageSource[],
	context: Context,
): Promise<{ readonly bytes: Buffer; readonly mimeType: string } | undefined> {
	const known = await chord(
		(ctx) => readKnownImageThing(picture, ctx),
		context,
	);
	let resolved = known;
	if (!resolved) {
		for (const source of sources) {
			resolved = await source(picture, context);
			if (resolved) break;
		}
	}
	if (!resolved) return undefined;
	if (resolved.format === "svg")
		throw new Error("SVG images can't be used as a bot picture");
	return {
		bytes: Buffer.from(resolved.data, "base64"),
		mimeType: "image/" + resolved.format,
	};
}

async function cutUp(
	path: string,
	env: Env,
	sources: readonly ImageSource[],
	context: Context,
) {
	const resolved = await resolveImageRef(path, sources, context);
	let bytes: Buffer;
	if (resolved) {
		bytes = resolved.bytes;
	} else {
		const read = await env?.readBinaryFile(path, context);
		if (!read?.ok) throw new Error("No readable picture at " + path);
		bytes = Buffer.from(read.value);
	}
	const sheet = sheetFrom(bytes);
	if (typeof sheet === "string") throw new Error(sheet);
	return keepPet(sheet, turnHub, context);
}

async function small(
	path: string,
	env: Env,
	images: Images,
	sources: readonly ImageSource[],
	context: Context,
) {
	const resolved = await resolveImageRef(path, sources, context);
	let bytes: Buffer;
	let mimeType: string;
	if (resolved) {
		bytes = resolved.bytes;
		mimeType = resolved.mimeType;
	} else {
		const fromExt = MIME[path.split(".").at(-1)?.toLowerCase() ?? ""];
		if (!env)
			throw new Error(
				"picture takes an image Thing ID or a file, and no filesystem is available here",
			);
		if (!fromExt)
			return keepPet(await sheetIn(path, env, context), turnHub, context);
		const read = await env.readBinaryFile(path, context);
		if (!read.ok) throw new Error("No readable picture at " + path);
		bytes = Buffer.from(read.value);
		mimeType = fromExt;
	}
	if (isPetSheet(bytes)) return keepPet(bytes, turnHub, context);
	const fitted = await fitImages(
		[
			{
				type: "image",
				mimeType,
				data: bytes.toString("base64"),
			},
		],
		{ maxWidth: FACE_SIZE, maxHeight: FACE_SIZE, maxBytes: FACE_BYTES },
		images,
	);
	const image =
		fitted.kind === "fitted"
			? fitted.content.find((part) => part.type === "image")
			: { mimeType, data: bytes.toString("base64") };
	if (!image || !("data" in image))
		throw new Error("That picture can't be used");
	return `data:${image.mimeType};base64,${image.data}`;
}
