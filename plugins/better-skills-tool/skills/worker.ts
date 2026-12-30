// What agents do with Roam skills besides reading them: make, change, and hand over in a mention.
import {
	agentTool,
	contribute,
	described,
	obj,
	opt,
	type Reference,
	str,
	arr,
	TextReplacement,
	ThingsList,
	until,
	withTicks,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	makeAsAgents,
	type SessionObjects,
	type KindToolsEntry,
	KindTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Budget,
	thingMention,
} from "@earendil-works/pi-roam/v1/worker/mentions";
import { SKILLS_TOOL_NAME } from "../contract.ts";
import { type RoamContext, skillsPlugin } from "../plugin.ts";
import { SkillReaders } from "../shared/roam-skill-readers/readers.ts";
import {
	Category,
	Description,
	FilePath,
	Markdown,
	SkillFile,
	SkillFiles,
	SkillId,
	SkillKind,
} from "./kind.ts";
import { skillName } from "./name.ts";

type FacetHost = Parameters<typeof contribute>[0];

const DESCRIPTION = described(
	Description,
	"What it's for and when to read it. Agents choose by this",
);
const CATEGORY = described(Category, "Lowercase, such as writing");
const NOTHING = obj({});

const INSTRUCTIONS = [
	"A skill you make works at once for agents in its place and everything below it: your chat, a project, or Global. Put it in the narrowest place that covers who needs it.",
	`Look for one that already covers the job first (${SKILLS_TOOL_NAME}) and improve that. Its id is at the end of what you read.`,
	"People working in a repository without Roam need files instead: .agents/skills/<name>/SKILL.md, with .claude/skills/<name> linked to it.",
	"Files: references/<topic>.md for detail that isn't always needed, scripts/<name> for code to run. Agents with a machine get the files copied there when they read the skill.",
	`Rename, move or remove a skill with the ${agentTool(Workspace.name, "things")} tools. Every change is kept as a version people can restore.`,
].join("\n");

const make = (here: SessionObjects["here"]) =>
	defineTool({
		name: "make",
		description: `Makes a skill in your chat, or in a place (${WORKSPACE_FROM})`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			description: DESCRIPTION,
			category: opt(CATEGORY),
			markdown: described(Markdown, "The instructions, without frontmatter"),
			files: opt(SkillFiles),
		}),
		structuredOutputSchema: obj({ skill: SkillId, read: str() }),
		execute: async ({ workspace, name, ...input }, _api, context) => {
			const skill = await chord(async (ctx) => {
				const at =
					workspace ??
					(ctx.principal?.kind === "worker"
						? (ctx.principal.session as unknown as WorkspaceId)
						: undefined);
				const list =
					at &&
					// Without a role there, making it says what to ask for.
					(await ctx
						.get(ThingsList, {
							workspace: at,
							kind: SkillKind.name,
							from: "here",
						})
						.catch(() => undefined));
				if (list) {
					const { rows } = await until(list.list, () => true, ctx);
					const same = rows.find(
						(row) => skillName(row.name) === skillName(name),
					);
					if (same)
						throw new Error(
							`${same.name} (${same.thing}) is already there. Change that one, or pick another name`,
						);
				}
				return makeAsAgents(here, workspace, SkillKind, { name, input }, ctx);
			}, context);
			return answered({ skill, read: "roam:" + skillName(name) });
		},
	});

const edit = defineTool({
	name: "edit",
	description:
		"Replaces exact pieces of a skill's instructions. Each old text must occur once",
	parameters: obj({
		skill: SkillId,
		edits: arr(TextReplacement, { min: 1, max: 100 }),
	}),
	structuredOutputSchema: NOTHING,
	execute: async ({ skill, edits }, _api, context) => {
		await chord(
			async (ctx) =>
				(await getThingWith(SkillKind, skill, "write", ctx)).edit(
					{ edits },
					ctx,
				),
			context,
		);
		return answered({});
	},
});

const change = defineTool({
	name: "change",
	description:
		"Changes a skill's description or category, or replaces its instructions. What you leave out stays",
	parameters: obj({
		skill: SkillId,
		description: opt(DESCRIPTION),
		category: opt(CATEGORY),
		markdown: opt(Markdown),
	}),
	structuredOutputSchema: NOTHING,
	execute: async ({ skill, ...fields }, _api, context) => {
		await chord(
			async (ctx) =>
				(await getThingWith(SkillKind, skill, "write", ctx)).change(
					fields,
					ctx,
				),
			context,
		);
		return answered({});
	},
});

const writeFile = defineTool({
	name: "write-file",
	description: "Adds or replaces a file in a skill",
	parameters: obj({ skill: SkillId, file: SkillFile }),
	structuredOutputSchema: NOTHING,
	execute: async ({ skill, file }, _api, context) => {
		await chord(
			async (ctx) =>
				(await getThingWith(SkillKind, skill, "write", ctx)).writeFile(
					file,
					ctx,
				),
			context,
		);
		return answered({});
	},
});

const removeFile = defineTool({
	name: "remove-file",
	description: "Removes a file from a skill",
	parameters: obj({ skill: SkillId, path: FilePath }),
	structuredOutputSchema: NOTHING,
	execute: async ({ skill, path }, _api, context) => {
		await chord(
			async (ctx) =>
				(await getThingWith(SkillKind, skill, "write", ctx)).removeFile(
					{ path },
					ctx,
				),
			context,
		);
		return answered({});
	},
});

const ENCODER = new TextEncoder();

/** The instructions from the start, whole lines within the budget. */
async function mentioned(
	skill: Reference<typeof SkillKind.contract>,
	budget: Budget,
	ctx: RoamContext,
) {
	const read = withTicks(skill, "read");
	if (!read) return { kind: "unavailable" } as const;
	const { markdown, files } = await read.content({}, ctx);
	const head = "Follow this skill:";
	const lines = markdown.split("\n");
	const kept: string[] = [];
	let bytes = ENCODER.encode(head).length;
	for (const line of lines) {
		bytes += ENCODER.encode(line).length + 1;
		if (bytes > budget.bytes || kept.length === budget.lines - 1) break;
		kept.push(line);
	}
	const content = [
		{ type: "text" as const, text: head + "\n" + kept.join("\n") },
	];
	const left = lines.length - kept.length;
	if (!left && !files.length) return { kind: "expanded", content } as const;
	const more = [
		...(left ? [left + " more lines"] : []),
		...(files.length ? [files.length + " files"] : []),
	].join(" and ");
	return {
		kind: "expanded",
		content,
		cut: `${more}; read it with ${SKILLS_TOOL_NAME}`,
	} as const;
}

const TOOLS: KindToolsEntry = {
	kind: SkillKind.name,
	description:
		"Skills: instructions agents follow, kept in Roam. Make one, or improve one, when you learn how a job is done here",
	instructions: INSTRUCTIONS,
	tools: ({ here }) => [make(here), edit, change, writeFile, removeFile],
};

/** Returns the switch for the writing tools: they are of no use where the agent can't read what it wrote. */
export function contributeSkillTools(host: FacetHost) {
	let enabled = false;
	let sync = () => {};
	host.serve(SkillReaders, {
		compose: (table) => table.some(({ value }) => value),
	});
	contribute(host, skillsPlugin.id("writing-tools"), (part) => {
		const readers = part.registry(SkillReaders);
		const offered = part.writable<readonly KindToolsEntry[]>([]);
		part.contribute(KindTools, offered);
		sync = () => {
			const next = enabled && !readers.value;
			if (next !== offered.value.length > 0) offered.set(next ? [TOOLS] : []);
		};
		part.on(readers, sync);
		part.onLive(() => sync());
	});
	contribute(host, skillsPlugin.id("mentions"), (part) => {
		thingMention(part, SkillKind, { expand: mentioned });
	});
	return (on: boolean) => {
		enabled = on;
		sync();
	};
}
