import {
	checkValue,
	type Context,
	described,
	type JsonValue,
	obj,
	oneOf,
	opt,
	type RequestId,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	raiseAsAgents,
	RequestSettled,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { type HeldServer, localServers, refKey } from "./servers.ts";
import { McpSkillEntry } from "../contract.ts";
import { SkillRequest } from "../requests.ts";
import type { Skill } from "../shared/skills.ts";
import {
	SKILLS_TOOL,
	skillInstructions,
	skillList,
} from "../shared/tool-copy.ts";
import { findServer, need, said, TOOL_NAMES } from "./tool-parts.ts";

/** The version of each skill a conversation loaded: its files are read as they were then. */
const loaded = new Map<string, string>();

export function skillsTool(servers: readonly HeldServer[]): CodeModeTool {
	return defineTool({
		name: TOOL_NAMES.skills,
		description: SKILLS_TOOL.description,
		parameters: obj({
			action: oneOf("list", "load", "read"),
			server: opt(described(str(), SKILLS_TOOL.server)),
			skill: opt(described(str(), SKILLS_TOOL.skill)),
			file: opt(described(str(), SKILLS_TOOL.file)),
		}),
		structuredOutputSchema: str(),
		replay: "safe",
		async execute(args, api, context) {
			if (args.action === "list") {
				const here = await localServers(servers, api.conversationId, context);
				return said(
					skillList(
						here
							.filter(({ part }) => !args.server || part === args.server)
							.flatMap(({ part, use }) =>
								use.skills.value.map((skill) => ({
									server: part,
									skill: { ...skill, frontmatter: {}, files: [] },
								})),
							),
					),
				);
			}
			const server = await findServer(servers, args.server).here(
				api.conversationId,
				context,
			);
			const uri = need(args.skill, "skill");
			const key = `${api.conversationId}|${refKey(server.ref)}|${uri}`;
			if (args.action === "read") {
				let version = loaded.get(key);
				if (version === undefined) {
					// Loaded before a restart: an approved version is still the one that was loaded, or it changed.
					const entry = await server.use.getSkill({ uri }, context);
					if (!entry.approved) throw new Error(`Load ${uri} first`);
					({ version } = entry);
				}
				const { blob, text } = await server.use.readSkillFile(
					{ uri, version, file: need(args.file, "file") },
					context,
				);
				return said(
					text ??
						`Not text (${Math.floor(((blob ?? "").length * 3) / 4)} bytes).`,
				);
			}
			return load(server, uri, key, api, context);
		},
	});
}

type Approval = {
	readonly request: RequestId;
	readonly entry: JsonValue;
};

async function load(
	{ part, ref, use }: HeldServer,
	uri: string,
	key: string,
	api: ToolExecutionApi,
	context: Context,
) {
	const waiting = api.checkpoint as Approval | undefined;
	const give = (entry: SkillData) => {
		loaded.set(key, entry.version);
		const skill: Skill = {
			uri,
			name: entry.name,
			description: entry.description,
			frontmatter: {},
			files:
				entry.version === ""
					? "dynamic"
					: entry.files.map((file) => ({
							uri: `${uri.slice(0, uri.lastIndexOf("/"))}/${file}`,
							digest: "",
							size: 0,
						})),
		};
		return said(skillInstructions(part, skill, entry.instructions));
	};
	if (waiting) {
		const { entry, request } = waiting;
		if (checkValue(McpSkillEntry, entry) !== undefined)
			throw new Error("Load the skill again");
		const asked = entry as unknown as SkillData;
		const settled = await api.readSignal(RequestSettled, request, context);
		if (settled?.kind !== "value")
			return {
				kind: "sleep" as const,
				signals: [RequestSettled.key(request)],
				checkpoint: waiting as unknown as JsonValue,
			};
		if (settled.value.status !== "resolved")
			throw new Error(`The user declined the skill ${asked.name}`);
		if (asked.version !== "")
			await use.approveSkill({ uri, version: asked.version }, context);
		// What the person saw is what the agent gets, whatever the server says by now.
		return give(asked);
	}
	const entry = await use.getSkill({ uri }, context);
	if (entry.approved) return give(entry);
	const { request } = await raiseAsAgents(
		SkillRequest,
		{
			input: {
				from: refKey(ref),
				server: part,
				skill: entry.name,
				description: entry.description,
				instructions: entry.instructions,
				files: entry.files,
				dynamic: entry.version === "",
				changed: entry.changed,
			},
			why: "",
		},
		context,
	);
	return {
		kind: "sleep" as const,
		signals: [RequestSettled.key(request)],
		checkpoint: { request, entry } as unknown as JsonValue,
	};
}

type SkillData = Awaited<ReturnType<HeldServer["use"]["getSkill"]>>;
