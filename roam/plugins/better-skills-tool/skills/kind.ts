// The skill kind: instructions agents here and below follow, with a description, a category, files and every version.
import {
	arr,
	defineSummary,
	editor,
	EpochMs,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	TextReplacement,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "../messages.ts";
import { skillsPlugin } from "../plugin.ts";

export const TEXT_MAX = 256 * 1024;
export const DESCRIPTION_MAX = 1024;
export const FILES_MAX = 50;

export const SkillText = skillsPlugin.text("text");
export const Markdown = str({ max: TEXT_MAX });
export const Description = str({ max: DESCRIPTION_MAX });
/** Lowercase words joined by hyphens, or empty. Agents list skills by it. */
export const Category = str({
	max: 64,
	pattern: "^$|^[a-z0-9]+(?:-[a-z0-9]+)*$",
});
/** Relative, no hidden or parent segments: it becomes a path on a machine. */
export const FilePath = str({
	min: 1,
	max: 200,
	pattern: "^[A-Za-z0-9_][A-Za-z0-9._-]*(?:/[A-Za-z0-9_][A-Za-z0-9._-]*)*$",
});

const fileFields = { path: FilePath, content: str({ max: TEXT_MAX }) };
export const SkillFile = obj(fileFields);
export type SkillFile = Static<typeof SkillFile>;
const detailFields = { description: Description, category: Category };
export const Details = obj(detailFields);
export type Details = Static<typeof Details>;
/** `who`: a person's or a session's id, empty for neither. */
export const Author = obj({
	kind: oneOf("person", "agent", "other"),
	who: str(),
});
export type Author = Static<typeof Author>;
export const SkillVersion = obj({ version: int(), at: EpochMs, by: Author });
export type SkillVersion = Static<typeof SkillVersion>;
export const SkillFiles = arr(SkillFile, { max: FILES_MAX });
/** A skill whole, as a version keeps it. */
export const SkillContent = obj({
	markdown: Markdown,
	...detailFields,
	files: SkillFiles,
});
export type SkillContent = Static<typeof SkillContent>;

const SkillSummary = defineSummary({
	version: 1,
	schema: Details,
	fields: ["category"],
});

export const SkillKind = skillsPlugin.thing("skill", {
	version: 1,
	make: { atLeast: editor },
	summary: SkillSummary,
	state: {
		...SkillText.state,
		details: Details,
		/** Paths only: reading one is a call. */
		files: arr(str()),
		/** Newest first. */
		versions: arr(SkillVersion),
	},
	methods: {
		...SkillText.methods,
		content: method(obj({}), SkillContent),
		readFile: method(obj({ path: FilePath }), str()),
		readVersion: method(obj({ version: int() }), SkillContent),
		/** Exact replacements in the text as it is now, merged with whoever types. */
		edit: method(
			obj({ edits: arr(TextReplacement, { min: 1, max: 100 }) }),
			nul(),
		),
		/** What is left out stays. */
		change: method(
			obj({
				markdown: opt(Markdown),
				description: opt(Description),
				category: opt(Category),
			}),
			nul(),
		),
		/** `base`: the content this one was made from. A file somebody else changed since is refused. */
		writeFile: method(
			obj({ ...fileFields, base: opt(str({ max: TEXT_MAX })) }),
			nul(),
		),
		removeFile: method(obj({ path: FilePath }), nul()),
		/** Keeps the text typed so far as a version. */
		keepVersion: method(obj({}), nul()),
		restore: method(obj({ version: int() }), nul()),
	},
	events: { ...SkillText.events },
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"details",
				"files",
				"versions",
				"content",
				"readFile",
				"readVersion",
				...SkillText.reads,
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"content",
				"edit",
				"change",
				"writeFile",
				"removeFile",
				"keepVersion",
				"restore",
				...SkillText.writes,
			],
			atLeast: participant,
		},
	},
	input: obj({
		description: opt(Description),
		category: opt(Category),
		markdown: opt(Markdown),
		files: opt(SkillFiles),
	}),
});

export type SkillId = IdOf<typeof SkillKind>;
export const SkillId = str<SkillId>();

/** Every skill of the Pi the reader may open, for the list in Settings. */
export const AllSkills = skillsPlugin.selection("all-skills", {
	kinds: [SkillKind],
	depth: "everything",
	sort: [{ by: "name", dir: "asc" }],
});
