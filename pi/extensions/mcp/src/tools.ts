// The tools agents get for what servers offer beyond their own tools.
import type { LlmContent } from "@earendil-works/pi-mcp";
import {
	defineTool,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { compile, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { EventDesk } from "./event-desk.ts";
import { isObject } from "./shared/protocol.ts";
import { EVENTS_TOOL, SKILLS_TOOL, TASKS_TOOL } from "./shared/tool-copy.ts";
import type { SkillShelf } from "./skill-shelf.ts";
import type { TaskBoard } from "./task-board.ts";

const action = <const T extends readonly [string, ...string[]]>(
	names: T,
	description: string,
) => ({ ...oneOf(names), type: "string" as const, description });

const SkillsParameters = obj({
	action: action(["list", "load", "read"], SKILLS_TOOL.action),
	server: opt(str({ description: SKILLS_TOOL.server })),
	skill: opt(str({ description: SKILLS_TOOL.skill })),
	file: opt(str({ description: SKILLS_TOOL.file })),
});
const EventsParameters = obj({
	action: action(
		["list", "subscribe", "unsubscribe", "status"],
		EVENTS_TOOL.action,
	),
	server: opt(str({ description: EVENTS_TOOL.server })),
	event: opt(str({ description: EVENTS_TOOL.event })),
	arguments: opt({
		...obj({}, { open: true }),
		description: EVENTS_TOOL.arguments,
	}),
	id: opt(str({ description: EVENTS_TOOL.id })),
});
const TasksParameters = obj({
	action: action(["status", "wait", "cancel"], TASKS_TOOL.action),
	id: opt(str({ description: TASKS_TOOL.id })),
});

const isSkills = compile(SkillsParameters).check;
const isEvents = compile(EventsParameters).check;
const isTasks = compile(TasksParameters).check;

const answer = (content: string | LlmContent[]) => ({
	content:
		typeof content === "string"
			? [{ type: "text" as const, text: content }]
			: content,
	details: {},
});

function need(value: string | undefined, name: string): string {
	if (!value) throw new Error(`${name} required`);
	return value;
}

export function featureTools(features: {
	readonly skills: SkillShelf;
	readonly events: EventDesk;
	readonly tasks: TaskBoard;
}): {
	readonly skills: ToolDefinition;
	readonly events: ToolDefinition;
	readonly tasks: ToolDefinition;
} {
	const { events, skills, tasks } = features;
	return {
		skills: defineTool({
			name: SKILLS_TOOL.name,
			label: "MCP skills",
			description: SKILLS_TOOL.description,
			parameters: SkillsParameters,
			async execute(_id, args, signal, _update, ctx) {
				if (!isSkills(args)) throw new Error("Invalid arguments");
				if (args.action === "list")
					return answer(await skills.list(args.server));
				const server = need(args.server, "server");
				const skill = need(args.skill, "skill");
				return answer(
					args.action === "load"
						? await skills.load(server, skill, ctx, signal)
						: await skills.read(server, skill, need(args.file, "file"), signal),
				);
			},
		}),
		events: defineTool({
			name: EVENTS_TOOL.name,
			label: "MCP events",
			description: EVENTS_TOOL.description,
			parameters: EventsParameters,
			async execute(_id, args, signal) {
				if (!isEvents(args)) throw new Error("Invalid arguments");
				switch (args.action) {
					case "list":
						return answer(await events.list(args.server, signal));
					case "subscribe":
						return answer(
							await events.subscribe(
								need(args.server, "server"),
								need(args.event, "event"),
								isObject(args.arguments) ? args.arguments : {},
								signal,
							),
						);
					case "unsubscribe":
						return answer(events.unsubscribe(need(args.id, "id")));
					default:
						return answer(events.status());
				}
			},
		}),
		tasks: defineTool({
			name: TASKS_TOOL.name,
			label: "MCP tasks",
			description: TASKS_TOOL.description,
			parameters: TasksParameters,
			async execute(_id, args, signal) {
				if (!isTasks(args)) throw new Error("Invalid arguments");
				if (args.action === "status") return answer(tasks.status());
				const id = need(args.id, "id");
				return answer(
					args.action === "wait"
						? await tasks.wait(id, signal)
						: await tasks.cancel(id),
				);
			},
		}),
	};
}
