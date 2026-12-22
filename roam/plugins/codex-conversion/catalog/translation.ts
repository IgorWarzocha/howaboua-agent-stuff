import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import type { JsonObject } from "@earendil-works/pi-roam/v1";
import { signature } from "./signature.ts";
import type { ToolPresentations } from "../tool-presentation.ts";

type Native = Agent["callable"][number];
export const replaced = new Set(["read", "write", "edit", "bash"]);
export function providerViewer(
	{ callable, model }: Pick<Agent, "callable" | "model">,
	presentations: ToolPresentations,
) {
	return (
		model &&
		callable.find((tool) =>
			presentations
				.get(tool.name)
				?.viewMediaFor?.(model.provider, model.modelId),
		)
	);
}

export function cellRegistrations(
	agent: Agent,
	presentations: ToolPresentations,
	reasoningAvailable: boolean,
) {
	const viewer = providerViewer(agent, presentations);
	// Preserve the registration pinned by saved cells. PCC's viewer calls the
	// provider through Durable; expose that provider's narrower argument shape.
	const delegate =
		viewer && agent.callable.some((t) => t.name === mediaToolName);
	const tools = agent.callable.filter(
		(t) =>
			(!presentations.get(t.name)?.viewMediaFor ||
				(!delegate && t === viewer)) &&
			(reasoningAvailable || t.name !== reasoningToolName) &&
			!replaced.has(t.name) &&
			// Roam observes a one-shot subagent's reply only as a top-level result.
			(t.name !== "reply" ||
				t.description !==
					"Gives your result to the agent that started you, in the shape it asked for, and ends your work after this step. Call it once, when you are done."),
	);
	return delegate
		? tools.map((t) =>
				t.name === mediaToolName
					? {
							...t,
							parameters: viewer.parameters,
							description: viewer.description,
						}
					: t,
			)
		: tools;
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

// Name each family from its plugin. A second family of the same name gets
// the kind as well. No alias may hide an actual registration.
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
		p["type"] === "object" &&
		p["properties"] &&
		typeof p["properties"] === "object" &&
		!("action" in p["properties"]) &&
		!p["oneOf"] &&
		!p["anyOf"] &&
		!p["allOf"] &&
		!p["$ref"]
	);
}

type Proposal = { members: Native[]; grouped: boolean; choices: string[] };
function propose(
	family: string,
	members: Native[],
	presentations: ToolPresentations,
): Proposal[] {
	const [, plugin, ...kind] = family.split("__");
	if (!plugin)
		return members.map((t) => ({
			members: [t],
			grouped: false,
			choices: [t.name],
		}));
	const prefix = family.split("__").slice(1).join("_");
	const scoped = family.replaceAll("__", "_");
	const combine = members.length > 1 && family !== "howaboua__pcc__settings";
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
			presentations.get(t.name)?.alias ??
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

export function translate(
	callable: Agent["callable"],
	presentations: ToolPresentations = new Map(),
) {
	const families = new Map<string, Native[]>();
	const proposals: Proposal[] = [];
	const native = new Set(callable.map((t) => t.name));
	for (const tool of callable) {
		const parts = tool.name.split("__");
		const family = parts.length >= 3 ? parts.slice(0, -1).join("__") : "";
		if (presentations.get(tool.name)?.alias) {
			proposals.push(...propose(family, [tool], presentations));
			continue;
		}
		const siblings = families.get(family) ?? [];
		siblings.push(tool);
		families.set(family, siblings);
	}
	for (const [family, members] of families)
		proposals.push(...propose(family, members, presentations));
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

export function directSignature(
	name: string,
	grouped: boolean,
	tool: Pick<Native, "name" | "parameters">,
) {
	const args =
		tool.name === patchToolName ? "patch: string" : signature(tool.parameters);
	const action = JSON.stringify(tool.name.split("__").at(-1));
	const input = grouped
		? "{action:" + action + (args === "{}" ? "}" : ", " + args.slice(1))
		: args;
	const call = "tools." + name + "(" + input + ")";
	return tool.name === mediaToolName ? "content(await " + call + ")" : call;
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

// Durable validates and reports the registered name. Only translate its
// diagnostic framing, never rewrite tool output or echo expanded arguments.
export function callDiagnostic(
	route: Route,
	target: string,
	{ code, message }: { code?: string; message: string },
) {
	const call =
		"tools." +
		route.name +
		(route.grouped ? "({action:" + JSON.stringify(leaf(target)) + "})" : "");
	if (code === "invalid_arguments") {
		const header = 'Validation failed for tool "' + target + '":\n';
		if (message.startsWith(header)) {
			const issues = message
				.slice(header.length)
				.split("\n\nReceived arguments:", 1)[0]!;
			return call + ": " + issues.replace(/^  - /, "");
		}
		const invalid = 'Invalid arguments for tool "' + target + '": ';
		if (message.startsWith(invalid))
			return call + ": " + message.slice(invalid.length);
	}
	const prefix = "Tool " + target + " ";
	return message.startsWith(prefix)
		? call + " " + message.slice(prefix.length)
		: message;
}

export function resolveCall(route: Route, input: JsonObject) {
	if (!route.grouped) return { target: route.members[0]!.name, input };
	if (!Object.keys(input).length) {
		const discovery = route.members.map((t) => ({
			action: leaf(t.name),
			args: argumentHint(t, `api("${route.name}","${leaf(t.name)}")`),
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
