// Worker facet of howaboua.skills: progressive skills tool, guidance section, and append-only catalog updates.

import {
	contribute,
	defineFacet,
	type JsonValue,
	obj,
	opt,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDoc,
	wrapSection,
	defineExtension,
	GenerationTask,
	hook,
	type Message,
	type PromptSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { MAX_OUTPUT_BYTES, runSkills } from "./catalog.ts";
import {
	CatalogNoticeEntry,
	DEFAULT_SKILLS_CONFIG,
	SKILLS_TOOL_NAME,
	SkillsSettingsKind,
} from "./contract.ts";
import { discoverVisibleSkills } from "./discovery.ts";
import { isValidSkillIdentifier } from "./frontmatter.ts";
import { skillsPlugin } from "./plugin.ts";
import { SkillFiles } from "./skill-files.ts";

const CatalogDoc = defineDoc<{ names: string[] | null }>({
	kind: "howaboua.skills.catalog",
	version: 1,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	checkpointWhen: () => true,
	initial: () => ({ names: null }),
});

function hasSkillsTool({ agent, env }: Parameters<PromptSection["render"]>[0]) {
	return (
		!!env &&
		(agent.callable.some((tool) => tool.name === SKILLS_TOOL_NAME) ||
			agent.tools.some((tool) => tool.name === SKILLS_TOOL_NAME))
	);
}

interface ActiveConfig {
	enabled: boolean;
	globalRoot: string;
	sessionRoot: string;
	includeProjectSkills: boolean;
	excludeUserAgentsSkills: boolean;
}

export default defineFacet((host, self) => {
	let active: ActiveConfig = { ...DEFAULT_SKILLS_CONFIG, enabled: false };
	let currentHarness: OpenHarness | undefined;

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: skillsPlugin.id("catalog-updates"),
			wraps: [
				wrapSection("skills", (native) => ({
					...native,
					render: (input, context) =>
						active.enabled && hasSkillsTool(input)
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
							const files = new SkillFiles(env, context);
							const discovered = await discoverVisibleSkills(files, config);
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
							const inlineAllowed =
								newlyAdded.length <= 12 &&
								newlyAdded.every((name) => isValidSkillIdentifier(name));
							const content = inlineAllowed
								? `New skills available through ${SKILLS_TOOL_NAME}: ${newlyAdded.join(", ")}`
								: `New skills available. Use ${SKILLS_TOOL_NAME} to see the updated catalog.`;
							notice = {
								role: "system",
								content,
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
			if (!use.enabled.value) return { again };

			const snapshot = { ...active };
			const tool = defineTool({
				name: SKILLS_TOOL_NAME,
				description: "Load skill instructions and references",
				parameters: obj({
					command: opt(str()),
				}),
				structuredOutputSchema: unknown(),
				replay: "safe",
				// Preserve the tool's own continuation footer and long lines up to the page budget.
				outputLimits: {
					maxBytes: MAX_OUTPUT_BYTES,
					maxLines: Number.MAX_SAFE_INTEGER,
				},
				async execute(args, api, context) {
					if (!api.env) {
						throw new Error(
							"skills requires the conversation's filesystem environment",
						);
					}
					const files = new SkillFiles(api.env, context);
					const { output, skillReads } = await runSkills(
						args.command ?? "",
						files,
						snapshot,
					);
					return {
						output: [{ type: "text" as const, text: output }],
						structuredOutput: output as JsonValue,
						details: { skillReads } as JsonValue,
					};
				},
			});

			const prompt: PromptSection[] = [
				{
					key: "skills_guidance",
					render: (input) =>
						hasSkillsTool(input)
							? `At the start of each context window, call ${SKILLS_TOOL_NAME} with {} to discover skills. Read applicable skills before work. Pass {command: "read <skill>"}.`
							: undefined,
				},
			];

			return {
				description:
					"Progressive hierarchical skill discovery (list categories, read skills and references on demand).",
				tools: [tool],
				prompt,
				again,
			};
		});
	});
});
