// Worker facet of howaboua.pcc: registers `apply_patch`, `view_media`, Psychoscript Code/Notebook execution,
// cache-safe auto reasoning (`change_reasoning` + `onRunEnd`), static Codex runtime guidelines adapted to the
// active settings, model scope filtering, and an append-only chronological time reminder hook.
// Keeps `howaboua.nested-agents-md` separate.

import {
	agentTool,
	type Context,
	contribute,
	defineFacet,
	described,
	type JsonValue,
	obj,
	oneOf,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	CompactionEntry,
	CompactionTask,
	type Conversation,
	defineExtension,
	GenerationTask,
	hook,
	section,
	WorkerRuntime,
	WorkerBusy,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	defineTool,
	type HarnessPart,
	HarnessPlugins,
	type HarnessTool,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AUTO_REASONING_TARGET_LEVELS,
	COMPACT_AUTO_REASONING_GUIDANCE,
	createAutoReasoningController,
	PLAIN_AUTO_REASONING_GUIDANCE,
} from "./auto-reasoning.ts";
import { PccSettingsKind, TimeReminderEntry } from "./contract.ts";
import { executePatch } from "./executor.ts";
import { describeFailure } from "./failure-diagnostics.ts";
import { createViewMediaTool } from "./media.ts";
import {
	type ExecutionMode,
	isAutoReasoningSupported,
	isModelInScope,
	type ModelScopeMode,
} from "./model-scope.ts";
import { ExecutePatchError, type PatchOutcome } from "./patch-outcome.ts";
import { pccPlugin } from "./plugin.ts";
import { createPsychoscriptController } from "./psychoscript.ts";
import { notebookProjection } from "./notebook-worker.ts";
import { discovery } from "./exposure.ts";
import {
	cellRegistrations,
	mediaToolName,
	patchToolName,
	reasoningToolName,
	replaced,
} from "./translation.ts";
import { tailorSection } from "./roam-scaffold.ts";
import { tailorDescription } from "./roam-descriptions.ts";

const PATCH_SYNTAX =
	"*** Begin Patch / *** End Patch. Actions: *** Add File: path (+ on every line) | *** Update File: path | *** Delete File: path. *** Move to: path immediately follows its Update File header; include a nonempty @@ hunk (one unchanged context line for a pure move). Headers: @@, @@ <exact code line> or @@ -5,6 +5,7 @@. Hunks MUST follow file order and MUST NOT overlap, including context; merge overlapping hunks. Copy exact context and indentation";

const patchParameters = obj({
	input: described(str(), PATCH_SYNTAX),
});

function patchDetails({ changes, exact }: PatchOutcome) {
	const files = changes.slice(0, 3).map((change) => {
		const target =
			change.kind === "update" && change.movePath
				? change.path + " → " + change.movePath
				: change.path;
		return (
			(change.kind === "add" ? "+ " : change.kind === "delete" ? "− " : "~ ") +
			(target.length > 128 ? target.slice(0, 127) + "…" : target)
		);
	});
	return { files, count: changes.length, exact };
}

const reasoningParameters = obj({
	level: oneOf(...AUTO_REASONING_TARGET_LEVELS),
});

const OUT_OF_SCOPE_PATCH_MESSAGE =
	"apply_patch is outside the active PCC model scope for this model. Use another editing tool or adjust PCC model scope.";

function buildGuidelines(options: {
	compact: boolean;
	executionMode: ExecutionMode;
	allowShell: boolean;
}): string {
	const lines: string[] = [];
	if (options.compact) {
		lines.push(
			"apply_patch→targeted edits; reread changed files before patching; one patch/file; batch independent files; finish patches before formatting",
		);
		lines.push("view_media→inspect local images, audio, videos");
		if (options.executionMode === "psychoscript-code") {
			lines.push(
				options.allowShell
					? "Psychoscript Code (exec/wait): persistent JS; tools.bindings({}); store/load survive reset; exec_command/write_stdin available"
					: "Psychoscript Code (exec/wait): persistent JS; tools.bindings({}); store/load survive reset",
			);
		} else if (options.executionMode === "psychoscript-notebook") {
			lines.push(
				options.allowShell
					? "Psychoscript Notebook (exec/wait/notebook): erasable TS; notebook({})→controls; private isolated=true→candidate, load replaces state; store/load; exec_command/write_stdin available"
					: "Psychoscript Notebook (exec/wait/notebook): erasable TS; notebook({})→controls; private isolated=true→candidate, load replaces state; store/load",
			);
		}
		lines.push(
			"JS/TS calls: bind complex strings first; avoid template literals with backticks/escapes/interpolation",
		);
		lines.push(
			"Shell: literal text with backticks/$/quotes→single quotes or <<'EOF', not JSON.stringify()",
		);
		return lines.join("\n");
	}

	lines.push(
		"Use apply_patch for targeted file additions, updates, moves, and deletions. Reread changed files before patching.",
	);
	lines.push(
		"Keep one patch per file; split oversized patches serially. Batch independent files with Promise.allSettled. Finish related patches before running formatters.",
	);
	lines.push(
		"Use view_media to inspect local images, audio recordings, and videos.",
	);
	if (options.executionMode === "psychoscript-code") {
		lines.push(
			options.allowShell
				? 'Use exec and wait for persistent JavaScript cells. List bindings with await tools.bindings({}). Values saved with store(k, v) survive resets (// @exec: {"reset":true}). Use tools.exec_command for commands and tools.write_stdin for running sessions.'
				: 'Use exec and wait for persistent JavaScript cells. List bindings with await tools.bindings({}). Values saved with store(k, v) survive resets (// @exec: {"reset":true}).',
		);
	} else if (options.executionMode === "psychoscript-notebook") {
		lines.push(
			options.allowShell
				? "Use exec and wait for persistent erasable TypeScript. Call notebook({}) for controls. In the private notebook, isolated=true saves a candidate. Loading it replaces live state. Use store(k, v)/load(k) for JSON persistence. Use tools.exec_command for commands and tools.write_stdin for running sessions."
				: "Use exec and wait for persistent erasable TypeScript. Call notebook({}) for controls. In the private notebook, isolated=true saves a candidate. Loading it replaces live state. Use store(k, v)/load(k) for JSON persistence.",
		);
	}
	lines.push(
		"Bind complex strings before calling tools from JS/TS. Avoid template literals when content has backticks, escapes, or interpolation.",
	);
	lines.push(
		"Follow shell quoting rules: pass literal multiline text with backticks, $, or quotes via single quotes or a single-quoted heredoc (<<'EOF'), not JSON.stringify() double quotes.",
	);
	return lines.join("\n");
}

// Durable freezes the request cut before hooks run. Persist first, then project
// the same entry into attempts whose cut predates it (including recovery).
export async function admitReminder(
	conv: Conversation,
	context: Context,
	minutes: number,
	now: number,
) {
	let page = await conv.entries({}, 100, undefined, context);
	let advanced = false;
	scan: for (;;) {
		for (const entry of page.items) {
			if (CompactionEntry.is(entry)) break scan;
			if (TimeReminderEntry.is(entry)) {
				if (!advanced) return entry.model?.[0];
				if (now - entry.data.observedAt < minutes * 60000) return;
				break scan;
			}
			if (
				entry.model?.some(
					(m) =>
						m.role === "user" ||
						(m.role === "assistant" &&
							m.stopReason !== "error" &&
							m.stopReason !== "aborted"),
				)
			)
				advanced = true;
		}
		if (!page.next) break;
		page = await conv.entries({}, 100, page.next, context);
	}
	const message = {
		role: "system" as const,
		content:
			"Current UTC time: " + new Date(now).toISOString().slice(0, 16) + "Z.",
		timestamp: now,
	};
	await conv.commit(async (tx) => {
		await tx.appendEntry(TimeReminderEntry, conv.id, {
			data: { observedAt: now },
			model: [message],
		});
	}, context);
	return message;
}

export default defineFacet((host, self) => {
	let activeConfig: {
		viewImageFallback: boolean;
		imageDescriptionModel: string;
		autoReasoning: boolean;
		timeReminderMinutes: number;
		modelScope: ModelScopeMode;
		modelOverrides: Readonly<Record<string, boolean>>;
		allowShell: boolean;
	} = {
		viewImageFallback: false,
		imageDescriptionModel: "",
		autoReasoning: false,
		timeReminderMinutes: 0,
		modelScope: "all",
		modelOverrides: {},
		allowShell: false,
	};
	let currentHarness: OpenHarness | undefined;
	let mode: ExecutionMode = "off";
	let compactStyle: boolean | undefined;
	let providerTypes = new Map<string, string>();
	const audioProviders = new Set<string>();
	const getProviderType = (providerId: string): string | undefined =>
		providerTypes.get(providerId);

	const autoReasoning = createAutoReasoningController({
		getConfig: () => activeConfig,
		getHarness: () => currentHarness,
		getProviderType,
	});

	let workerRuntime: () => WorkerRuntime = () => {
		throw new Error("PCC worker is not running");
	};
	let acquireShell: () => () => void = () => {
		throw new Error("PCC shell is not running");
	};
	const psychoscript = createPsychoscriptController({
		publish: notebookProjection(host).publish,
		isAudioProvider: (id) => audioProviders.has(id),
		acquireShell: () => acquireShell(),
		getRuntime: () => workerRuntime(),
		getConfig: () => activeConfig,
		getHarness: () => currentHarness,
		getProviderType,
	});

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: pccPlugin.id("hooks"),
			hooks: [
				hook(CompactionTask, {
					async beforeCompact(_input, api) {
						await psychoscript.checkpoint(api.conversationId);
					},
				}),
				hook(GenerationTask, {
					async beforeRequest({ messages }, api, context) {
						const compact = compactStyle;
						if (compact === undefined) return;
						const agent = await api.agent(context);
						const ref = agent.model;
						const model = ref && api.models.getModel(ref.provider, ref.modelId);
						const controls = new Set([
							"exec",
							"wait",
							...(mode === "psychoscript-notebook" ? ["notebook"] : []),
						]);
						const scoped = isModelInScope(
							ref
								? {
										provider: ref.provider,
										providerType: getProviderType(ref.provider),
										api: model?.api,
										id: ref.modelId,
									}
								: undefined,
							activeConfig.modelScope,
							activeConfig.modelOverrides,
						);
						const execution =
							mode !== "off" &&
							scoped &&
							[...controls].every((name) =>
								agent.tools.some((t) => t.name === name),
							);
						const reasoningAvailable =
							scoped && !!model && isAutoReasoningSupported(model);
						const callable = cellRegistrations(
							agent.callable,
							reasoningAvailable,
						);
						const native = new Set(callable.map((t) => t.name));
						const keep = (name: string) =>
							(scoped || (name !== patchToolName && name !== mediaToolName)) &&
							(reasoningAvailable || name !== reasoningToolName) &&
							(execution
								? name !== "codemode" &&
									!replaced.has(name) &&
									!native.has(name)
								: mode === "off" || !controls.has(name));
						const prompt = execution
							? discovery(callable, activeConfig.allowShell)
							: undefined;
						let history = messages;
						const minutes = activeConfig.timeReminderMinutes;
						const open = currentHarness;
						if (scoped && minutes > 0 && open && !open.closing) {
							const conv = await open.durable.conversation(
								api.conversationId,
								context,
							);
							const reminder =
								conv &&
								(await admitReminder(conv, context, minutes, api.now()));
							if (
								reminder?.role === "system" &&
								!messages.some(
									(m) =>
										m.role === "system" &&
										m.timestamp === reminder.timestamp &&
										m.content === reminder.content,
								)
							)
								history = [...messages, reminder];
						}
						return {
							messages: history.map((m, i) => {
								if (m.role !== "system") return m;
								const sections = { ...m.sections };
								if (scoped)
									for (const [key, value] of Object.entries(sections))
										if (typeof value === "string")
											sections[key] = tailorSection(
												key,
												value,
												compact,
												execution,
											);
								if (execution) {
									delete sections.codemode;
									if (i === 0) sections["pcc-tools"] = prompt!;
								} else if (!scoped || mode !== "off")
									delete sections["pcc-guidelines"];
								return {
									...m,
									sections,
									toolsAdded: m.toolsAdded
										?.filter((t) => keep(t.name))
										.map((t) => (scoped ? tailorDescription(t, compact) : t)),
									toolsRemoved: m.toolsRemoved?.filter((t) => keep(t.name)),
								};
							}),
						};
					},
					async onRunEnd(_end, api, context) {
						await autoReasoning.settle(api.conversationId, api.models, context);
					},
				}),
			],
		}),
	]);

	// Separate object avoids a HarnessPlugins <-> SessionHarness Chord registry cycle.
	contribute(host, pccPlugin.id("harness-watch"), (part) => {
		const harness = part.registry(SessionHarness);
		part.on(harness, (snap) => {
			const next = snap.kind === "value" ? snap.value : undefined;
			if (currentHarness && next !== currentHarness) {
				void psychoscript.stop();
			}
			currentHarness = next;
		});
	});

	contribute(host, pccPlugin.id("worker"), (object) => {
		const runtime = object.registry(WorkerRuntime);
		workerRuntime = () => runtime.value;
		const busy = object.writable(0);
		object.contribute(WorkerBusy, busy);
		object.open(
			async () => {
				let live = true;
				acquireShell = () => {
					if (!live || runtime.value.ending)
						throw new Error("PCC worker closing");
					busy.set(busy.value + 1);
					return () => {
						if (live) busy.set(busy.value - 1);
					};
				};
				const unregister = runtime.value.atEnd(async () => psychoscript.stop());
				return async () => {
					live = false;
					try {
						await psychoscript.stop();
					} finally {
						unregister();
					}
				};
			},
			(close) => close(),
		);
		const viewMediaTool = createViewMediaTool({
			getRuntime: () => runtime.value,
			getProviderType,
			getConfig: () => activeConfig,
		});

		thingHarness(object, ModelProvider, (things) => {
			const next = new Map<string, string>();
			audioProviders.clear();
			for (const item of things) {
				if (item.ref.state.value.kind === "live") {
					next.set(item.thing, item.ref.info.value.providerType);
					if (item.kind === "howaboua.openai-responses.provider")
						audioProviders.add(item.thing);
				}
			}
			providerTypes = next;
			return {};
		});

		thingHarness(object, PccSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) {
				compactStyle = undefined;
				void psychoscript.stop();
				mode = "off";
				activeConfig = {
					...activeConfig,
					viewImageFallback: false,
					imageDescriptionModel: "",
					autoReasoning: false,
					timeReminderMinutes: 0,
					allowShell: false,
				};
				return {};
			}

			const scope = use.modelScope.value;
			compactStyle = use.compactGuidelines.value;
			const overrides = use.modelOverrides.value;
			const executionMode = use.executionMode.value;
			if (
				executionMode !== mode ||
				(activeConfig.allowShell && !use.allowShell.value)
			)
				void psychoscript.stop();
			mode = executionMode;
			activeConfig = {
				viewImageFallback: use.viewImageFallback.value,
				imageDescriptionModel: use.imageDescriptionModel.value,
				autoReasoning: use.autoReasoning.value,
				timeReminderMinutes: use.timeReminderMinutes.value,
				modelScope: scope,
				modelOverrides: overrides,
				allowShell: use.allowShell.value,
			};

			const again = againAll(
				againWhen([use.compactGuidelines], (v) => v),
				againWhen([use.viewImageFallback], (v) => v),
				againWhen([use.imageDescriptionModel], (v) => v),
				againWhen([use.autoReasoning], (v) => v),
				againWhen([use.timeReminderMinutes], (v) => v),
				againWhen([use.modelScope], (v) => v),
				againWhen([use.modelOverrides], (v) => v),
				againWhen([use.executionMode], (v) => v),
				againWhen([use.allowShell], (v) => v),
			);

			const tools: HarnessTool[] = [];
			tools.push(
				defineTool({
					name: agentTool(PccSettingsKind.name, "apply_patch"),
					description: "Patch files using Codex Begin/End Patch syntax.",
					parameters: patchParameters,
					subject: (_args, outcome) => ({ patch: outcome?.details ?? null }),
					structuredOutputSchema: unknown(),
					executionMode: "sequential",
					replay: "unsafe",
					async execute(args, api, context) {
						const agent = await api.agent(context);
						const model = agent.model
							? api.models.getModel(agent.model.provider, agent.model.modelId)
							: undefined;
						if (
							!isModelInScope(
								model
									? {
											provider: model.provider,
											providerType: getProviderType(model.provider),
											api: model.api,
											id: model.id,
										}
									: agent.model
										? {
												provider: agent.model.provider,
												providerType: getProviderType(agent.model.provider),
												id: agent.model.modelId,
											}
										: undefined,
								activeConfig.modelScope,
								activeConfig.modelOverrides,
							)
						) {
							throw new Error(OUT_OF_SCOPE_PATCH_MESSAGE);
						}
						if (!api.env)
							throw new Error("apply_patch requires an execution environment");
						try {
							const outcome = await executePatch(api.env, args.input, context);
							return {
								details: patchDetails(outcome),
								output: [
									{
										type: "text" as const,
										text: outcome.exact
											? "OK"
											: "Applied patch. Change details may be incomplete. Inspect the affected paths",
									},
								],
								structuredOutput: {
									status: "success",
									exact: outcome.exact,
									changes: outcome.changes.length,
								} as JsonValue,
								diagnostics: (outcome.serializationWarnings ?? []).map(
									(message) => ({
										severity: "warn" as const,
										message,
									}),
								),
							};
						} catch (error) {
							if (!(error instanceof ExecutePatchError)) throw error;
							const { message, failedTargets } = describeFailure(
								api.env,
								error,
							);
							for (const warning of error.outcome.serializationWarnings ?? []) {
								api.diagnostic({ severity: "warn", message: warning });
							}
							if (!error.hasPartialSuccess())
								throw new Error(message, { cause: error });
							return {
								details: patchDetails(error.outcome),
								output: [{ type: "text" as const, text: message }],
								isError: true,
								structuredOutput: {
									status: "partial_failure",
									failedTargets,
								} as JsonValue,
							};
						}
					},
				}),
			);
			tools.push(viewMediaTool);

			if (executionMode === "psychoscript-code") {
				tools.push(...psychoscript.codeTools());
			} else if (executionMode === "psychoscript-notebook") {
				tools.push(...psychoscript.notebookTools());
			}

			if (use.autoReasoning.value) {
				tools.push(
					defineTool({
						name: agentTool(PccSettingsKind.name, "change_reasoning"),
						description: use.compactGuidelines.value
							? COMPACT_AUTO_REASONING_GUIDANCE
							: PLAIN_AUTO_REASONING_GUIDANCE,
						parameters: reasoningParameters,
						structuredOutputSchema: unknown(),
						executionMode: "sequential",
						replay: "safe",
						async execute(args, api, context) {
							const details = await autoReasoning.adjust(
								args.level,
								api,
								context,
							);
							return {
								output: [
									{
										type: "text" as const,
										text: `${JSON.stringify(details)}\nResets to ${details.floor} when the run ends.`,
									},
								],
								structuredOutput: details as JsonValue,
							};
						},
					}),
				);
			}

			const prompt: NonNullable<HarnessPart["prompt"]>[number][] = [];
			const text = buildGuidelines({
				compact: use.compactGuidelines.value,
				executionMode,
				allowShell: use.allowShell.value,
			});
			prompt.push(
				section("pcc-guidelines", (input) => {
					const ref = input.agent.model;
					if (
						!isModelInScope(
							ref
								? {
										provider: ref.provider,
										providerType: getProviderType(ref.provider),
										id: ref.modelId,
									}
								: undefined,
							scope,
							overrides,
						)
					) {
						return undefined;
					}
					return text;
				}),
			);

			return {
				description:
					"Bundled Codex conversion tools (`apply_patch`, `view_media`, Psychoscript Code/Notebook, `change_reasoning`), static runtime guidelines, model scope, and time reminders.",
				tools,
				prompt,
				again,
			};
		});
	});
});
