// Worker facet of howaboua.nested-agents-md: lazy scoped AGENTS.md discovery without busting prompt cache.

import { createHash } from "node:crypto";
import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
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
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { NestedAgentsEntry, NestedAgentsMdSettingsKind } from "./contract.ts";
import { shellDiscovery } from "./shared/shell-commands.ts";
import { pccShellTargets } from "./shell.ts";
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

type Context = Parameters<ExecutionEnv["joinPath"]>[1];
type Guidance = { path: string; text: string; alreadyRead?: boolean };

// Nested results belong to the calling program, not the model. Carry guidance
// up the task tree without changing what a cell reads from its tools.
const NestedGuidance = defineDoc<{ files: Guidance[] }>({
	kind: "howaboua.nested-agents-md.pending",
	version: 1,
	scope: "task",
	checkpointWhen: () => true,
	initial: () => ({ files: [] }),
});

async function ancestors(
	env: ExecutionEnv,
	start: string,
	seen: Set<string>,
	context: Context,
	stopAtRepo: boolean,
) {
	const chain: string[] = [];
	let dir = start;
	while (!seen.has(dir)) {
		seen.add(dir);
		chain.push(dir);
		if (stopAtRepo) {
			const git = await env.joinPath([dir, ".git"], context);
			if (git.ok && (await env.fileInfo(git.value, context)).ok) break;
		}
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
	readText?: string,
) {
	const dirs: string[] = [];
	const files: Guidance[] = [];
	// Roam owns AGENTS.md at and above the conversation folder, including
	// switches that deliberately hide those instructions.
	const seen = new Set<string>();
	const cwd = await env.canonicalPath(env.cwd, context);
	if (!cwd.ok) return files;
	await ancestors(env, cwd.value, seen, context, false);
	for (const target of typeof targets === "string" ? [targets] : targets) {
		const real = await env.canonicalPath(target, context);
		const absolute = real.ok ? real : await env.absolutePath(target, context);
		if (!absolute.ok || seen.has(absolute.value)) continue;
		if (
			readText !== undefined &&
			real.ok &&
			[target, real.value].some((path) => /(?:^|[\\/])AGENTS\.md$/.test(path))
		) {
			const file = await env.readTextFile(real.value, context);
			if (file.ok && file.value === readText)
				return [{ path: real.value, text: readText.trim(), alreadyRead: true }];
		}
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
		const dir = real.ok ? start : await env.canonicalPath(start.value, context);
		dirs.push(
			...(await ancestors(
				env,
				dir.ok ? dir.value : start.value,
				seen,
				context,
				true,
			)),
		);
	}
	for (const dir of dirs) {
		const path = await env.joinPath([dir, "AGENTS.md"], context);
		if (!path.ok) continue;
		const real = await env.canonicalPath(path.value, context);
		if (!real.ok) continue;
		const info = await env.fileInfo(real.value, context);
		if (!info.ok || info.value.kind !== "file") continue;
		const file = await env.readTextFile(real.value, context);
		if (file.ok && file.value.trim())
			files.push({ path: real.value, text: file.value.trim() });
	}
	return files;
}

function render(files: Guidance[]) {
	return files.map((f) => "## " + f.path + "\n" + f.text).join("\n\n");
}

// Claim each revision once, even when parallel calls discover the same file.
function changed(
	environments: Revisions,
	env: ExecutionEnv,
	files: Guidance[],
) {
	const key = "env:" + env.id;
	environments[key] ??= {};
	// Re-read the document draft: the object assigned above is copied on write.
	const saved = environments[key];
	return files.filter(({ path, text, alreadyRead }) => {
		const revision = createHash("sha256").update(text).digest("hex");
		if (saved[path] === revision) return false;
		saved[path] = revision;
		return !alreadyRead;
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
						if (!enabled) return;
						const nested = await api.snapshot(
							NestedGuidance,
							api.taskId,
							context,
						);
						const shell = call.name === "exec" || call.name === "wait";
						const path =
							call.arguments?.["path"] ?? call.arguments?.["file_path"];
						const direct =
							!result.isError && typeof path === "string" ? path : "";
						const command =
							call.name === "bash" &&
							!result.isError &&
							typeof call.arguments?.["command"] === "string"
								? call.arguments["command"]
								: "";
						if (!shell && !direct && !command && !nested) return;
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
							? pccShellTargets(result.details, env)
							: command
								? shellDiscovery(command, env.cwd).targets
								: direct;
						const discovered = [...(nested?.files ?? [])];
						const output = result.output;
						const readText =
							!call.parent &&
							call.name === "read" &&
							output?.length === 1 &&
							output[0]?.type === "text"
								? output[0].text
								: undefined;
						if (typeof targets === "string" ? targets.length : targets.size)
							discovered.push(
								...(await discover(env, targets, context, readText)),
							);
						if (!discovered.length) return;
						const conv = await open.durable.conversation(
							api.conversationId,
							context,
						);
						if (!conv) return;
						const parent = call.parent;
						if (parent) {
							await conv.commit(async (tx) => {
								const pending = await tx.doc(NestedGuidance, parent.taskId);
								pending.files.push(...discovered);
							}, context);
							return;
						}
						const files = await conv.commit(async (tx) => {
							const doc = await tx.doc(ScopesDoc, api.conversationId);
							const files = changed(doc.environments, env, discovered);
							// PCC already shows the diagnostics in its Steps description.
							if (files.length && !shell)
								await tx.appendEntry(NestedAgentsEntry, api.conversationId, {
									data: { paths: files.map((file) => file.path) },
								});
							return files;
						}, context);
						if (!files.length) return;
						// Durable appends diagnostics after bounding the tool's own output.
						return {
							...result,
							diagnostics: [
								...(result.diagnostics ?? []),
								...files.map((file) => ({
									severity: "info" as const,
									code: "nested_agents_md",
									message:
										"Loaded " +
										file.path.split(/[\\/]/).slice(-2).join("/") +
										"\n\n" +
										render([file]),
								})),
							],
						};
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
			return {
				again: againWhen([use.enabled], (v) => v),
			};
		});
	});
});
