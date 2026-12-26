// Who a bot is, as its own agent reads and changes it.
import {
	bool,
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
	fitImages,
	GenerationTask,
	hook,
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
import { BotKind, FACE_SIZE } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { turnHub } from "../hub.ts";
import { sheetFrom } from "./moods.ts";
import { isPetSheet, keepPet, sheetIn } from "./pet.ts";
import {
	ANIMATED,
	HOW_PET,
	INTRODUCE,
	OWN_NAME,
	rules,
	standing,
	STEP_ASIDE,
	UNWATCHED,
	WATCHED,
	WATCHED_AGAIN,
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

/** The first two keep what this window saw first. Changed rules count at once. */
export const residentSections = (use: Use) => [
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
	section("rules", () => rules(use.rules.value, use.may.value)),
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

/** Its page says who it is, so Roam's own introduction goes. */
export const withoutIntroduction = hook(GenerationTask, {
	beforeRequest: ({ messages }) => ({
		messages: messages.map((message) => {
			if (
				message.role !== "system" ||
				!message.sections?.["identity"] ||
				!messages.some(
					(other) => other.role === "system" && other.sections?.["who_you_are"],
				)
			)
				return message;
			const { identity: _identity, ...sections } = message.sections;
			return { ...message, sections };
		}),
	}),
});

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

export const introduceTool = (use: Use, images: () => Images): HarnessTool =>
	defineTool({
		name: "introduce_yourself",
		direct: true,
		scope: "main",
		description: INTRODUCE,
		parameters: obj({
			name: opt(str({ max: 32, pattern: "^[^\\s@]+$" })),
			good_for: opt(str({ max: 80 })),
			picture: opt(str()),
			animated: opt(described(bool(), ANIMATED)),
		}),
		structuredOutputSchema: str(),
		async execute({ name, good_for, picture, animated }, { env }, context) {
			if (picture === "how")
				return {
					output: [{ type: "text", text: HOW_PET }],
					structuredOutput: HOW_PET,
				};
			const face =
				picture === undefined
					? undefined
					: animated
						? await cutUp(picture, env, context)
						: await small(picture, env, images(), context);
			await chord(
				async (ctx) =>
					use.introduce(
						{
							...(name === undefined ? {} : { handle: name }),
							...(good_for === undefined ? {} : { about: good_for }),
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
async function cutUp(path: string, env: Env, context: Context) {
	const read = await env?.readBinaryFile(path, context);
	if (!read?.ok) throw new Error("No readable picture at " + path);
	const sheet = sheetFrom(Buffer.from(read.value));
	if (typeof sheet === "string") throw new Error(sheet);
	return keepPet(sheet, turnHub, context);
}

async function small(path: string, env: Env, images: Images, context: Context) {
	const mimeType = MIME[path.split(".").at(-1)?.toLowerCase() ?? ""];
	if (!env) throw new Error("picture takes a file, and there are none here");
	if (!mimeType)
		return keepPet(await sheetIn(path, env, context), turnHub, context);
	const read = await env.readBinaryFile(path, context);
	if (!read.ok) throw new Error("No readable picture at " + path);
	const bytes = Buffer.from(read.value);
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
