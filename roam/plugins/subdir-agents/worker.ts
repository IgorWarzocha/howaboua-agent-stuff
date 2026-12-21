// Worker facet of howaboua.nested-agents-md: lazy scoped AGENTS.md discovery without busting prompt cache.

import { createHash } from "node:crypto";
import {
	agentTool,
	arr,
	contribute,
	defineFacet,
	obj,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDoc,
	defineExtension,
	type ExecutionEnv,
	hook,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { NestedAgentsEntry, NestedAgentsMdSettingsKind } from "./contract.ts";
import { commandTargets, shellTargets } from "./shell.ts";
import { nestedAgentsPlugin } from "./plugin.ts";

type Revisions = Record<string, Record<string, string>>;
const ScopesDoc = defineDoc<{ environments: Revisions }>({
	kind: "howaboua.nested-agents-md.revisions",
	version: 1,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	checkpointWhen: () => true,
	initial: () => ({ environments: {} }),
});

const discoverName = agentTool(NestedAgentsMdSettingsKind.name, "discover");

type Context = Parameters<ExecutionEnv["joinPath"]>[1];
type Guidance = { path: string; text: string };

async function ancestors(
	env: ExecutionEnv,
	start: string,
	seen: Set<string>,
	context: Context,
) {
	const chain: string[] = [];
	let dir = start;
	while (!seen.has(dir)) {
		seen.add(dir);
		chain.push(dir);
		const parent = await env.joinPath([dir, ".."], context);
		if (!parent.ok) break;
		dir = parent.value;
	}
	return chain.reverse();
}

async function discover(
	env: ExecutionEnv,
	targets: string | Set<string>,
	context: Context,
) {
	const dirs: string[] = [];
	const files: Guidance[] = [];
	// Roam owns AGENTS.md at and above the conversation folder, including
	// switches that deliberately hide those instructions.
	const seen = new Set<string>();
	await ancestors(env, env.cwd, seen, context);
	for (const target of typeof targets === "string" ? [targets] : targets) {
		const absolute = await env.absolutePath(target, context);
		if (!absolute.ok || seen.has(absolute.value)) continue;
		const info = await env.fileInfo(absolute.value, context);
		// An explicit path can name a planned file. Shell arguments, on the
		// other hand, are only candidates until the environment confirms them.
		if (
			!info.ok &&
			(typeof targets !== "string" || info.error.code !== "not_found")
		)
			continue;
		const start =
			info.ok && info.value.kind === "directory"
				? absolute
				: await env.joinPath([absolute.value, ".."], context);
		if (!start.ok) continue;
		dirs.push(...(await ancestors(env, start.value, seen, context)));
	}
	for (const dir of dirs) {
		const path = await env.joinPath([dir, "AGENTS.md"], context);
		if (!path.ok) continue;
		const info = await env.fileInfo(path.value, context);
		if (!info.ok || info.value.kind !== "file") continue;
		const file = await env.readTextFile(path.value, context);
		if (file.ok && file.value.trim())
			files.push({ path: path.value, text: file.value.trim() });
	}
	return files;
}

function render(files: Guidance[]) {
	return files.map((f) => "## " + f.path + "\n" + f.text).join("\n\n");
}

// Compare and record in the delivery transaction. Concurrent discoveries can
// read the same file, but only one can deliver that revision per conversation.
function changed(
	environments: Revisions,
	env: ExecutionEnv,
	files: Guidance[],
) {
	const key = "env:" + env.id;
	environments[key] ??= {};
	// Re-read the document draft: the object assigned above is copied on write.
	const saved = environments[key];
	return files.filter(({ path, text }) => {
		const revision = createHash("sha256").update(text).digest("hex");
		if (saved[path] === revision) return false;
		saved[path] = revision;
		return true;
	});
}

export default defineFacet((host, self) => {
	let enabled = false;
	let currentHarness: OpenHarness | undefined;

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: nestedAgentsPlugin.id("auto-discover"),
			hooks: [
				hook(ToolTask, {
					async afterTool(call, result, api, context) {
						if (!enabled || call.name === discoverName) return;
						const shell = call.name === "exec" || call.name === "wait";
						const path = call.arguments?.path ?? call.arguments?.file_path;
						const direct =
							!result.isError && typeof path === "string" ? path : "";
						const command =
							call.name === "bash" &&
							!result.isError &&
							typeof call.arguments?.command === "string"
								? call.arguments.command
								: "";
						if (!shell && !direct && !command) return;
						const open = currentHarness;
						if (!open || open.closing) return;
						const location = await open.location(
							conversationKey(api.conversationId),
							context,
						);
						if (!location) return;
						const env = await open.env(location, context);
						if (!env) return;
						const targets = shell
							? shellTargets(result.details, env)
							: command
								? commandTargets(command, env.cwd)
								: direct;
						if (typeof targets !== "string" && !targets.size) return;
						const discovered = await discover(env, targets, context);
						if (!discovered.length) return;
						const conv = await open.durable.conversation(
							api.conversationId,
							context,
						);
						if (!conv) return;
						await conv.commit(async (tx) => {
							const doc = await tx.doc(ScopesDoc, api.conversationId);
							const files = changed(doc.environments, env, discovered);
							if (!files.length) return;
							await tx.appendEntry(NestedAgentsEntry, api.conversationId, {
								data: { paths: files.map((f) => f.path) },
								model: [
									{
										role: "system",
										content:
											"Scoped project guidance discovered:\n\n" + render(files),
										timestamp: api.now(),
									},
								],
							});
						}, context);
					},
				}),
			],
		}),
	]);

	contribute(host, nestedAgentsPlugin.id("harness-watch"), (part) => {
		const harness = part.registry(SessionHarness);
		part.on(harness, (snap) => {
			currentHarness = snap.kind === "value" ? snap.value : undefined;
		});
	});

	contribute(host, nestedAgentsPlugin.id("worker"), (object) => {
		thingHarness(object, NestedAgentsMdSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) {
				enabled = false;
				return {};
			}
			enabled = use.enabled.value;
			const again = againWhen([use.enabled], (v) => v);
			if (!use.enabled.value) return { again };

			const discoverTool = defineTool({
				name: discoverName,
				description:
					"Read new or changed ancestor AGENTS.md guidance for a path",
				parameters: obj({ path: str() }),
				structuredOutputSchema: obj({
					files: arr(obj({ path: str(), text: str() })),
				}),
				async execute(args, api, context) {
					if (!api.env)
						throw new Error(
							"nested-agents-md requires an execution environment",
						);
					const env = api.env;
					const discovered = await discover(env, args.path, context);
					const files = await api.commit(async (tx) => {
						const doc = await tx.doc(ScopesDoc, api.conversationId);
						return changed(doc.environments, env, discovered);
					}, context);
					const text = render(files) || "No new AGENTS.md files found.";
					return {
						output: [{ type: "text" as const, text }],
						structuredOutput: { files },
					};
				},
			});

			return {
				description:
					"Lazy scoped AGENTS.md discovery (cache-safe append-only entries).",
				tools: [discoverTool],
				again,
			};
		});
	});
});
