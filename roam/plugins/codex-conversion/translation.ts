import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import type { JsonObject } from "@earendil-works/pi-roam/v1";
import { signature } from "./signature.ts";

type Native = Agent["callable"][number];
export const replaced = new Set(["read", "write", "edit", "bash"]);
// Roam observes a one-shot subagent's reply only as a top-level result.
export function cellRegistrations(
	callable: Agent["callable"],
	reasoningAvailable: boolean,
) {
	return callable.filter(
		(t) =>
			(reasoningAvailable || t.name !== reasoningToolName) &&
			!replaced.has(t.name) &&
			(t.name !== "reply" ||
				t.description !==
					"Gives your result to the agent that started you, in the shape it asked for, and ends your work after this step. Call it once, when you are done."),
	);
}
export const reasoningToolName = "howaboua__pcc__settings__change_reasoning";
export const patchToolName = "howaboua__pcc__settings__apply_patch";
export const mediaToolName = "howaboua__pcc__settings__view_media";
export type Route = {
	name: string;
	members: readonly Native[];
	grouped: boolean;
};
const reserved = new Set([
	...replaced,
	"exec_command",
	"write_stdin",
	"then",
	"constructor",
	"prototype",
	"__proto__",
	"shell",
	"exec",
	"wait",
	"notebook",
]);
const leaf = (name: string) => name.split("__").at(-1) ?? name;
const identifier = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name);
const aliases = new Map([
	["howaboua__sites__settings__documentation", "sites_documentation"],
	["howaboua__web__settings__run", "web__run"],
	["howaboua__nested_agents_md__settings__discover", "nested_agents_md"],
]);

// Name each family from its plugin. A second family of the same name gets
// the kind as well. No alias may hide an actual registration.
const separate = new Set([
	"howaboua__pcc__settings",
	"howaboua__comms__settings",
	"howaboua__sites__settings",
]);
const generic = new Set([
	"make",
	"list",
	"get",
	"set",
	"config",
	"configure",
	"run",
	"status",
	"open",
	"close",
	"start",
	"stop",
	"remove",
	"create",
	"delete",
	"update",
	"search",
	"send",
	"help",
	"cancel",
	"tools",
	...reserved,
]);
function canGroup(tool: Native) {
	const p = tool.parameters as JsonObject;
	return (
		p.type === "object" &&
		p.properties &&
		typeof p.properties === "object" &&
		!("action" in p.properties) &&
		!p.oneOf &&
		!p.anyOf &&
		!p.allOf &&
		!p.$ref
	);
}

type Proposal = { members: Native[]; grouped: boolean; choices: string[] };
function propose(family: string, members: Native[]): Proposal[] {
	const [, plugin, ...kind] = family.split("__");
	if (!plugin)
		return members.map((t) => ({
			members: [t],
			grouped: false,
			choices: [t.name],
		}));
	const prefix = family.split("__").slice(1).join("_");
	const scoped = family.replaceAll("__", "_");
	const combine = members.length > 1 && !separate.has(family);
	if (combine && members.every(canGroup)) {
		const short =
			plugin === "tools"
				? kind.length
					? kind.join("_") + "_tools"
					: scoped
				: plugin;
		return [{ members, grouped: true, choices: [short, prefix, scoped] }];
	}
	return members.map((t) => {
		const action = leaf(t.name);
		const short =
			aliases.get(t.name) ??
			(combine
				? plugin + "_" + action
				: generic.has(action)
					? prefix + "_" + action
					: action);
		return {
			members: [t],
			grouped: false,
			choices: [short, prefix + "_" + action, scoped + "_" + action],
		};
	});
}

export function translate(callable: Agent["callable"]) {
	const families = new Map<string, Native[]>();
	const native = new Set(callable.map((t) => t.name));
	for (const tool of callable) {
		const parts = tool.name.split("__");
		const family = parts.length >= 3 ? parts.slice(0, -1).join("__") : "";
		const siblings = families.get(family) ?? [];
		siblings.push(tool);
		families.set(family, siblings);
	}
	const proposals = Array.from(families, ([family, members]) =>
		propose(family, members),
	).flat();
	const routes = new Map<string, Route>();
	// Resolve ties together, not by registration order. Every surviving choice
	// must be unique at its tier and not taken by a higher-priority alias.
	let pending = proposals;
	for (const tier of [0, 1, 2]) {
		const counts = new Map<string, number>();
		for (const proposal of pending) {
			const name = proposal.choices[tier];
			if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
		}
		pending = pending.filter(({ choices, members, grouped }) => {
			const name = choices[tier];
			if (
				!name ||
				!identifier(name) ||
				reserved.has(name) ||
				routes.has(name) ||
				counts.get(name) !== 1 ||
				(native.has(name) && members[0]?.name !== name)
			)
				return true;
			routes.set(name, { name, members, grouped });
			return false;
		});
	}
	for (const { members } of pending) {
		for (const tool of members) {
			let name = tool.name;
			if (reserved.has(name)) {
				name = "native__" + name;
				while (native.has(name) || routes.has(name)) name = "native__" + name;
			}
			routes.set(name, { name, members: [tool], grouped: false });
		}
	}
	return routes;
}

export function memberContract(route: Route, t: Native) {
	return {
		...(route.grouped ? { action: leaf(t.name) } : {}),
		registeredName: t.name,
		description: t.description,
		parameters: t.parameters,
		...(t.structuredOutputSchema ? { output: t.structuredOutputSchema } : {}),
	};
}

export function contract(route: Route) {
	const members = route.members.map((t) => memberContract(route, t));
	if (!route.grouped && members[0]?.registeredName === patchToolName) {
		const parameters = route.members[0]!.parameters as JsonObject;
		const properties = parameters.properties as JsonObject;
		return { ...members[0], name: route.name, parameters: properties.input };
	}
	return {
		name: route.name,
		description: route.grouped
			? "Pass {action, ...args}. Call with {} to list actions."
			: members[0]!.description,
		...(route.grouped
			? { actions: members }
			: {
					registeredName: members[0]!.registeredName,
					parameters: members[0]!.parameters,
					...(members[0]!.output ? { output: members[0]!.output } : {}),
				}),
	};
}

function argumentHint(t: Native, fallback: string) {
	const args = signature(t.parameters);
	return args.length > 240 || args.includes("unknown") ? fallback : args;
}

export function groupSignatures(route: Route) {
	return route.members
		.map((t) => leaf(t.name) + " " + argumentHint(t, "…"))
		.join("\n");
}

export function actionTool(route: Route, action: unknown) {
	return route.grouped
		? route.members.find((t) => leaf(t.name) === action)
		: undefined;
}

export function resolveCall(route: Route, input: JsonObject) {
	if (!route.grouped) return { target: route.members[0]!.name, input };
	if (!Object.keys(input).length) {
		const discovery = route.members.map((t) => ({
			action: leaf(t.name),
			args: argumentHint(t, "See ALL_TOOLS"),
		}));
		return { discovery };
	}
	const { action, ...args } = input;
	const tool = actionTool(route, action);
	if (!tool)
		throw new Error(
			"Unknown action for " + route.name + ". Call with {} to list actions.",
		);
	return { target: tool.name, input: args };
}
