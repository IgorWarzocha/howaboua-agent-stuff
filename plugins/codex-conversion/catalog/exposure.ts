import type { Agent } from "@earendil-works/pi-roam/v1/worker";
import type { CatalogueRow, ToolExposure } from "../contract.ts";
import { PSYCHOSCRIPT_ENVIRONMENT } from "../shared/execution-copy.ts";
import { askToolName, REPORTS } from "./agent-guidance.ts";
import {
	cellReferences,
	directSignature,
	mediaToolName,
	patchToolName,
	reasoningToolName,
	rolloverToolName,
	summary,
	translate,
} from "./translation.ts";

import type { ToolPresentations } from "../shared/roam-pcc/tool-presentation.ts";
import { shellContracts } from "../shell/command.ts";

const directTools = new Set([
	patchToolName,
	mediaToolName,
	reasoningToolName,
	"pi__docs__tools__list",
	"pi__docs__tools__read",
]);
// Match registrations, not aliases: another plugin can claim a short name.
const hiddenFamilies = new Set([
	"pi__canvas__board",
	"pi__coding__project",
	"pi__control__plugins",
	"pi__control__tools",
	"pi__docs__tools",
	"pi__harness__codemode",
	"pi__harness__places",
	"pi__mcp__files",
	"pi__mcp__server",
	"pi__prompt__agents_files",
	"pi__prompt__instructions",
	"pi__prompt__skills",
	"pi__prompt__templates",
	"pi__providers__model_provider",
	"pi__public_address__address",
	"pi__sessions__defaults",
	"pi__sessions__session",
	"pi__terminals__tools",
	"pi__vcs__tools",
]);
function initial(id: string, presentations?: ToolPresentations) {
	const preferred = presentations?.get(id)?.exposure;
	if (preferred) return preferred;
	if (directTools.has(id)) return "direct";
	const family = id.slice(0, id.lastIndexOf("__"));
	return hiddenFamilies.has(family) ? "hidden" : "deferred";
}
function exposure(
	modes: ToolExposure,
	id: string,
	presentations?: ToolPresentations,
) {
	return Object.hasOwn(modes, id) ? modes[id] : initial(id, presentations);
}
export function advertised(
	modes: ToolExposure,
	id: string,
	presentations?: ToolPresentations,
) {
	const mode = exposure(modes, id, presentations);
	return mode === "direct" || mode === "deferred";
}
export function toolCatalogue(
	callable: Agent["callable"],
	presentations: ToolPresentations,
): CatalogueRow[] {
	return Array.from(
		translate(
			callable.filter((tool) => tool.name !== rolloverToolName),
			presentations,
		).values(),
		({ name, grouped, members }) => ({
			name,
			grouped,
			members: members.map((tool) => ({
				id: tool.name,
				initial: initial(tool.name, presentations),
				signature: directSignature(name, grouped, tool),
			})),
		}),
	);
}
// Namespace summaries often start with the group's display name. Keep its
// purpose here; the full description and instructions stay available in api().
function useCase(name: string, description: string, namespace: boolean) {
	const words = name.toLowerCase().split("_");
	const text = summary(description)
		.replace(/\. \{\}.*$/, "")
		.replace(/^([\w -]+):\s+/, (prefix: string, title: string) =>
			title
				.toLowerCase()
				.split(/[ _-]/)
				.some((word) => words.includes(word) || words.includes(word + "s"))
				? ""
				: prefix,
		);
	const clause = namespace ? text.split("; ", 1)[0]! : text;
	if (clause.length <= 112) return clause;
	const boundary = clause.slice(0, 113).lastIndexOf(", ");
	if (boundary >= 50) return clause.slice(0, boundary);
	return clause.slice(0, 112).replace(/\s+\S*$/, "") + "…";
}

const groupHints = new Map<string, Record<string, string>>([
	[
		"pi__agent_to_agent__messages",
		{
			list: "list sessions",
			send: "send messages",
			answer: "answer→read final answers",
			stop: "stop agents",
		},
	],
	[
		"pi__model_tools__tools",
		{
			models: "models",
			generate_images: "generate_images",
			classify: "classify JSON/images",
			make: "make→settings",
			config: "config",
			switch: "switch",
		},
	],
	[
		"howaboua__mcp__server",
		{
			make: "make",
			config: "config→read status/settings",
			configure: "configure",
			reconnect: "reconnect",
			ask_sign_in: "ask_sign_in",
			ask_credentials: "ask_credentials",
		},
	],
]);

function groupHint(first: string, listed: Agent["callable"]) {
	const family = first.slice(0, first.lastIndexOf("__"));
	const labels = groupHints.get(family);
	if (!labels) return;
	const actions = listed.map((tool) => tool.name.slice(family.length + 2));
	const hints = Object.entries(labels)
		.filter(([action]) => actions.includes(action))
		.map(([, hint]) => hint);
	return (hints.length ? hints : actions).join(", ");
}

export function discovery(
	callable: Agent["callable"],
	allowShell: boolean,
	modes: ToolExposure,
	presentations: ToolPresentations,
	connecting: readonly string[],
) {
	const routes = translate(
		callable.filter((tool) => tool.name !== rolloverToolName),
		presentations,
	);
	const cellNames = cellReferences(routes);
	const references = (name: string, args?: string) => {
		if (!advertised(modes, name, presentations)) return;
		for (const route of routes.values()) {
			if (!route.members.some((member) => member.name === name)) continue;
			const tool = "tools." + route.name;
			if (!route.grouped)
				return args === undefined ? tool : tool + "({" + args + "})";
			const action = JSON.stringify(name.split("__").at(-1));
			const rest = args ?? "…";
			return tool + "({action:" + action + (rest ? "," + rest : "") + "})";
		}
	};
	let reasoning: string | undefined;
	const signatures: string[] = [],
		groups: string[] = [],
		deferred: string[] = [];
	for (const route of routes.values()) {
		const listed: Agent["callable"][number][] = [];
		for (const tool of route.members) {
			const mode = exposure(modes, tool.name, presentations);
			if (mode === "deferred") listed.push(tool);
			else if (mode === "direct") {
				const call = directSignature(route.name, route.grouped, tool);
				if (tool.name === reasoningToolName)
					reasoning = call + "\n" + tool.description;
				else
					signatures.push(
						call +
							"; " +
							cellNames(summary(tool.description)) +
							// Not every model has seen this patch format.
							(tool.name === patchToolName
								? '. Unsure of syntax→text(api("' + route.name + '"))'
								: ""),
					);
			}
		}
		const first = listed[0];
		if (!first) continue;
		const hint = route.grouped && groupHint(first.name, listed);
		if (hint) {
			groups.push(route.name + ": " + hint);
			continue;
		}
		const namespace =
			listed.length === route.members.length
				? first.namespace?.description
				: undefined;
		const purpose = route.grouped
			? namespace ||
				listed
					.map((t) => summary(t.description) || t.name.split("__").at(-1))
					.join("; ")
			: first.description;
		const label = useCase(
			route.name,
			cellNames(purpose),
			route.grouped && !!namespace,
		);
		const emptyDiscovery =
			!route.grouped && /\{\}/.test(first.description ?? "");
		const entry =
			label && label !== route.name ? route.name + ": " + label : route.name;
		(route.grouped ? groups : deferred).push(
			emptyDiscovery ? entry + " ({})" : entry,
		);
	}
	if (allowShell) {
		for (const tool of shellContracts)
			signatures.push(directSignature(tool.name, false, tool));
		signatures.push(
			"Filter large output at source. tty:true for input. Shell exits auto-reported; don’t poll. session_id→write_stdin, not wait. Stop: only session_id and terminate:true",
		);
	}
	const spawn = references("pi__subagents__tools__spawn");
	const send = references(
		"pi__subagents__tools__send",
		' to:"reviewer", message:"…"',
	);
	const peer = references("pi__agent_to_agent__messages__send");
	const workspaces = references("pi__things__workspace__workspaces", "");
	const ask = references(askToolName, "");
	const prompt = [
		PSYCHOSCRIPT_ENVIRONMENT,
		"exec: await tools.NAME(args); text(value)→output. Direct signatures:",
		...signatures,
		groups.length ? "Groups: {action,...args}\n" + groups.join("\n") : "",
		deferred.length ? "Deferred:\n" + deferred.join("\n") : "",
		spawn &&
			spawn +
				" async. Reuse by name. Own a scope or delegate it; don’t do both.",
		connecting.length
			? "Connecting: " +
				connecting.join(", ") +
				". Known full names (tools.mcp__server__tool) wait for registration. Don’t guess aliases."
			: "",
		send && "Steer the next step, e.g. " + send,
		(spawn || send) && REPORTS,
		peer && peer + " steers across sessions; no report.",
		ask && "Inbox usage→text(await " + ask + ")",
		(groups.length || deferred.length) &&
			"MUST NOT guess actions or arg names/shapes.",
		"Call known signatures directly. Names: text(api()). Search ALL_TOOLS by name or description. Deferred: text(api(name)); tools marked ({})→await tools.NAME({}) for actions+args. Unfamiliar group→text(api(group)) first, then text(api(group,listedAction))",
		workspaces &&
			"Workspace kind→copy kind from await " + workspaces + " before filtering",
	]
		.filter(Boolean)
		.join("\n");
	return { prompt, references, reasoning };
}
