// Worker facet of howaboua.skills: progressive skills tool, guidance section, and append-only catalog updates.

import {
	agentTool,
	bool,
	type Context,
	contribute,
	defineFacet,
	described,
	int,
	type JsonValue,
	obj,
	opt,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import {
	type ConversationId,
	defineDoc,
	defineExtension,
	GenerationTask,
	hook,
	type Message,
	type PromptSection,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { discoverVisibleSkills } from "./catalog/discovery.ts";
import { EnvironmentSkills } from "./catalog/environment.ts";
import {
	CatalogNoticeEntry,
	DEFAULT_SKILLS_CONFIG,
	SKILLS_TOOL_NAME,
	SkillsSettingsKind,
} from "./contract.ts";
import { skillsPlugin } from "./plugin.ts";
import { MAX_OUTPUT_BYTES, runSkills } from "./shared/command.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import {
	type ExternalSkillEntry,
	type ExternalSkillProvider,
	ExternalSkillProviders,
} from "./shared/roam-skills/providers.ts";
import {
	newSkillsNotice,
	REFERENCE_USAGE,
	SKILLS_COMMAND,
	SKILLS_DESCRIPTION,
	SKILLS_USAGE,
} from "./shared/tool-copy.ts";

const STATUS_TOOL_NAME = agentTool(SkillsSettingsKind.name, "status");
const StatusOutput = obj({
	enabled: bool(),
	globalRoot: str(),
	sessionRoot: str(),
	includeProjectSkills: bool(),
	excludeUserAgentsSkills: bool(),
	nativeSkills: obj({
		held: bool(),
		user: bool(),
		project: bool(),
	}),
	externalSkillCount: int(),
});

const CatalogDoc = defineDoc<{ names: string[] | null }>({
	kind: "howaboua.skills.catalog",
	version: 1,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	checkpointWhen: () => true,
	initial: () => ({ names: null }),
});

function agentHasSkillsTool(
	input: Parameters<PromptSection["render"]>[0],
): boolean {
	return (
		input.agent.callable.some((tool) => tool.name === SKILLS_TOOL_NAME) ||
		input.agent.tools.some((tool) => tool.name === SKILLS_TOOL_NAME)
	);
}

interface ActiveConfig {
	enabled: boolean;
	globalRoot: string;
	sessionRoot: string;
	includeProjectSkills: boolean;
	excludeUserAgentsSkills: boolean;
}

interface NativeSkillsState {
	held: boolean;
	user: boolean;
	project: boolean;
}

function effectiveDiscoveryConfig(
	config: ActiveConfig,
	native: NativeSkillsState,
) {
	return {
		globalRoot: config.globalRoot,
		sessionRoot: config.sessionRoot,
		includeProjectSkills: config.includeProjectSkills && native.project,
		includeUserSkills: native.user,
		excludeUserAgentsSkills: config.excludeUserAgentsSkills,
	};
}

function formatExternalSkills(entries: readonly ExternalSkillEntry[]): string {
	if (entries.length === 0) return "";
	const lines = ["# EXTERNAL"];
	for (const entry of entries) {
		const desc = entry.description.replace(/\s+/g, " ").trim();
		lines.push(
			`- ${entry.name} (${entry.source}): ${desc} — load via ${entry.loadHint}`,
		);
	}
	return lines.join("\n");
}

function findExternalSkill(
	entries: readonly ExternalSkillEntry[],
	name: string,
): ExternalSkillEntry | undefined {
	return (
		entries.find((entry) => entry.name === name) ??
		entries.find((entry) => `${entry.source}:${entry.name}` === name)
	);
}

function formatExternalLoadHint(entry: ExternalSkillEntry): string {
	return `External skill "${entry.name}" (${entry.source}) must be loaded through its provider so approval gates are preserved:\n${entry.loadHint}`;
}

export default defineFacet((host, self) => {
	host.serve(ExternalSkillProviders, {
		compose: (table) =>
			table
				.map(({ value }) => value)
				.filter((value): value is ExternalSkillProvider => value !== undefined),
	});
	contribute(host, skillsPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[SKILLS_TOOL_NAME]: { alias: "skills", exposure: "direct" },
			[STATUS_TOOL_NAME]: { alias: "skills_status", exposure: "deferred" },
		});
	});
	let active: ActiveConfig = { ...DEFAULT_SKILLS_CONFIG, enabled: false };
	let readNativeSkills: () => NativeSkillsState = () => ({
		held: false,
		user: true,
		project: true,
	});
	let currentHarness: OpenHarness | undefined;
	let externalProviders: () => readonly ExternalSkillProvider[] = () => [];

	async function loadExternalSkills(
		conversationId: ConversationId,
		context: Context,
	): Promise<ExternalSkillEntry[]> {
		const providers = externalProviders();
		if (providers.length === 0) return [];
		const batches = await Promise.all(
			providers.map((provider) =>
				provider(conversationId, context).catch(() => []),
			),
		);
		const seen = new Set<string>();
		const result: ExternalSkillEntry[] = [];
		for (const batch of batches) {
			for (const entry of batch) {
				const key = `${entry.source}\0${entry.name}`;
				if (seen.has(key)) continue;
				seen.add(key);
				result.push(entry);
			}
		}
		return result;
	}

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: skillsPlugin.id("catalog-updates"),
			wraps: [
				wrapSection("skills", (native) => ({
					...native,
					render: (input, context) =>
						active.enabled && !!input.env && agentHasSkillsTool(input)
							? undefined
							: native.render(input, context),
				})),
			],
			hooks: [
				hook(GenerationTask, {
					async beforeRequest(request, api, context) {
						const config = { ...active };
						if (!config.enabled) return;
						// Check once per user turn rather than every intermediate tool call.
						if (request.messages.at(-1)?.role !== "user") return;
						const open = currentHarness;
						if (!open || open.closing) return;
						const location = await open.location(
							conversationKey(api.conversationId),
							context,
						);
						if (!location) return;
						const env = await open.env(location, context);
						if (!env) return;

						let names: string[];
						try {
							const files = new EnvironmentSkills(env, context);
							const discovered = await discoverVisibleSkills(
								files,
								effectiveDiscoveryConfig(config, readNativeSkills()),
							);
							names = [...new Set(discovered.map((s) => s.name))].sort();
						} catch {
							// Broken fallback catalogs fail the tool, not every turn.
							return;
						}

						const snap = await api.snapshot(
							CatalogDoc,
							api.conversationId,
							context,
						);
						const previous = snap?.names ? new Set(snap.names) : undefined;
						const added = previous
							? names.filter((name) => !previous.has(name))
							: [];
						if (added.length === 0) {
							if (!previous || previous.size !== names.length) {
								const conv = await open.durable.conversation(
									api.conversationId,
									context,
								);
								if (!conv) return;
								await conv.commit(async (tx) => {
									const doc = await tx.doc(CatalogDoc, api.conversationId);
									doc.names = names;
								}, context);
							}
							return;
						}

						const conv = await open.durable.conversation(
							api.conversationId,
							context,
						);
						if (!conv) return;
						let notice: Message | undefined;
						await conv.commit(async (tx) => {
							const doc = await tx.doc(CatalogDoc, api.conversationId);
							const prev = doc.names ? new Set(doc.names) : undefined;
							const newlyAdded = prev
								? names.filter((name) => !prev.has(name))
								: [];
							doc.names = names;
							if (newlyAdded.length === 0) return;
							notice = {
								role: "system",
								content: newSkillsNotice(newlyAdded),
								timestamp: Date.now(),
							};
							await tx.appendEntry(CatalogNoticeEntry, api.conversationId, {
								data: { names, added: newlyAdded },
								model: [notice],
							});
						}, context);
						return notice
							? { messages: [...request.messages, notice] }
							: undefined;
					},
				}),
			],
		}),
	]);

	contribute(host, skillsPlugin.id("harness-watch"), (part) => {
		const harness = part.registry(SessionHarness);
		part.on(harness, (snap) => {
			currentHarness = snap.kind === "value" ? snap.value : undefined;
		});
		const held = part.registry(HeldThings);
		readNativeSkills = () => {
			const things = held.value?.things.get(SkillsKind.name) as
				| readonly HeldThing<typeof SkillsKind>[]
				| undefined;
			const nearest = things?.at(-1);
			const read = nearest ? withTicks(nearest.ref, "read") : undefined;
			if (!read) return { held: false, user: true, project: true };
			return {
				held: true,
				user: read.user.value,
				project: read.project.value,
			};
		};
		const providers = part.registry(ExternalSkillProviders);
		externalProviders = () => providers.value;
	});

	contribute(host, skillsPlugin.id("worker"), (object) => {
		thingHarness(object, SkillsSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) {
				active = { ...DEFAULT_SKILLS_CONFIG, enabled: false };
				return {};
			}
			active = {
				enabled: use.enabled.value,
				globalRoot: use.globalRoot.value,
				sessionRoot: use.sessionRoot.value,
				includeProjectSkills: use.includeProjectSkills.value,
				excludeUserAgentsSkills: use.excludeUserAgentsSkills.value,
			};
			const again = againAll(
				againWhen([use.enabled], (v) => v),
				againWhen([use.globalRoot], (v) => v),
				againWhen([use.sessionRoot], (v) => v),
				againWhen([use.includeProjectSkills], (v) => v),
				againWhen([use.excludeUserAgentsSkills], (v) => v),
			);
			const statusTool = defineTool({
				name: STATUS_TOOL_NAME,
				description:
					"Inspect effective progressive Skills settings, native Roam Skills switches, and external skill provider count (read-only).",
				parameters: obj({}),
				structuredOutputSchema: StatusOutput,
				replay: "safe",
				async execute(_args, api, context) {
					const external = await loadExternalSkills(
						api.conversationId,
						context,
					);
					return answered({
						enabled: use.enabled.value,
						globalRoot: use.globalRoot.value,
						sessionRoot: use.sessionRoot.value,
						includeProjectSkills: use.includeProjectSkills.value,
						excludeUserAgentsSkills: use.excludeUserAgentsSkills.value,
						nativeSkills: { ...readNativeSkills() },
						externalSkillCount: external.length,
					});
				},
			});
			if (!use.enabled.value) {
				return {
					description: "Skills (disabled here; inspect status)",
					tools: [statusTool],
					again,
				};
			}

			const snapshot = { ...active };
			const tool = defineTool({
				name: SKILLS_TOOL_NAME,
				description: SKILLS_DESCRIPTION,
				parameters: obj({
					command: opt(described(str(), SKILLS_COMMAND)),
				}),
				structuredOutputSchema: unknown(),
				replay: "safe",
				// Preserve the tool's own continuation footer and long lines up to the page budget.
				outputLimits: {
					maxBytes: MAX_OUTPUT_BYTES,
					maxLines: Number.MAX_SAFE_INTEGER,
				},
				async execute(args, api, context) {
					const rawCommand = (args.command ?? "").trim();
					const external = await loadExternalSkills(
						api.conversationId,
						context,
					);
					const usage = "command: " + SKILLS_USAGE;

					if (!api.env) {
						if (external.length === 0) {
							throw new Error(
								"skills requires the conversation's filesystem environment",
							);
						}
						const parts = rawCommand.split(/\s+/).filter(Boolean);
						const [action, firstArg] = parts;
						if (!action) {
							const text = `${usage}\nSeparate full commands with semicolons. ${REFERENCE_USAGE}\n\n${formatExternalSkills(external)}`;
							return {
								output: [{ type: "text" as const, text }],
								structuredOutput: text as JsonValue,
							};
						}
						if (
							action === "list" &&
							(parts.length === 1 ||
								(parts.length === 2 && firstArg === "external"))
						) {
							const text = `${REFERENCE_USAGE}\n\n${formatExternalSkills(external)}`;
							return {
								output: [{ type: "text" as const, text }],
								structuredOutput: text as JsonValue,
							};
						}
						if (action === "read" && firstArg) {
							const match = findExternalSkill(external, firstArg);
							if (match) {
								const text = formatExternalLoadHint(match);
								return {
									output: [{ type: "text" as const, text }],
									structuredOutput: text as JsonValue,
								};
							}
						}
						throw new Error(
							"skills requires the conversation's filesystem environment for local skills; call without arguments to list available external skills.",
						);
					}

					const files = new EnvironmentSkills(api.env, context);
					const discoveryConfig = effectiveDiscoveryConfig(
						snapshot,
						readNativeSkills(),
					);
					let discoveredPromise:
						| ReturnType<typeof discoverVisibleSkills>
						| undefined;
					const discover = () =>
						(discoveredPromise ??= discoverVisibleSkills(
							files,
							discoveryConfig,
						));

					const parts = rawCommand.split(/\s+/).filter(Boolean);
					const [action, firstArg] = parts;
					if (
						external.length > 0 &&
						!rawCommand.includes(";") &&
						!rawCommand.includes("--offset")
					) {
						if (action === "read" && firstArg) {
							const fsSkills = await discover();
							const localMatch = fsSkills.some((s) => s.name === firstArg);
							const extMatch = !localMatch
								? findExternalSkill(external, firstArg)
								: undefined;
							if (extMatch) {
								const text = formatExternalLoadHint(extMatch);
								return {
									output: [{ type: "text" as const, text }],
									structuredOutput: text as JsonValue,
								};
							}
						}
						if (
							action === "list" &&
							parts.length === 2 &&
							firstArg === "external"
						) {
							const fsSkills = await discover();
							if (!fsSkills.some((s) => s.category === "external")) {
								const text = `${REFERENCE_USAGE}\n\n${formatExternalSkills(external)}`;
								return {
									output: [{ type: "text" as const, text }],
									structuredOutput: text as JsonValue,
								};
							}
						}
					}

					const { output, skillReads } = await runSkills(
						args.command ?? "",
						files,
						discover,
						usage,
					);
					let finalOutput = output;
					if (
						external.length > 0 &&
						!rawCommand.includes("--offset") &&
						(!action || (action === "list" && parts.length === 1)) &&
						!finalOutput.includes("\n\n---\nIncomplete:")
					) {
						const section = formatExternalSkills(external);
						finalOutput = finalOutput.endsWith("No skills available.")
							? finalOutput.slice(0, -"No skills available.".length) + section
							: `${finalOutput}\n\n${section}`;
					}
					return {
						output: [{ type: "text" as const, text: finalOutput }],
						diagnostics: files.problems.map((message) => ({
							severity: "warn" as const,
							code: "invalid_skill",
							message,
						})),
						structuredOutput: finalOutput as JsonValue,
						details: { skillReads } as JsonValue,
					};
				},
			});

			const prompt: PromptSection[] = [
				{
					key: "skills_guidance",
					render: (input) =>
						(!!input.env || externalProviders().length > 0) &&
						agentHasSkillsTool(input)
							? `${SKILLS_TOOL_NAME}: {} at each context start. Read applicable skills before work`
							: undefined,
				},
			];

			return {
				description: "Skill catalog and on-demand instructions",
				tools: [tool, statusTool],
				prompt,
				again,
			};
		});
	});
});
