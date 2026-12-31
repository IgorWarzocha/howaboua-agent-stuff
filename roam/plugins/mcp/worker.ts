import {
	type Context,
	contribute,
	defineFacet,
	type NativeWatchable,
	type SessionId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	GenerationTask,
	hook,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	type HarnessPart,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { McpServerKind } from "./contract.ts";
import { AppNote } from "./entries.ts";
import { mcpPlugin } from "./plugin.ts";
import {
	appContext,
	EVENTS_TOOL,
	SKILLS_TOOL,
	TASKS_TOOL,
} from "./shared/tool-copy.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import { ExternalSkillProviders } from "./shared/roam-skills/providers.ts";
import { McpFilesKind } from "./files-kind.ts";
import { FileServers } from "./worker/file-servers.ts";
import { filesTools } from "./worker/files-tools.ts";
import { serveFileServers } from "./worker/follow-session.ts";
import { eventsTool } from "./worker/events-tool.ts";
import { KIND_TOOLS } from "./worker/kind-tools.ts";
import { resourcesTool } from "./worker/resources-tool.ts";
import { namespaceOf, serverTools } from "./worker/server-tools.ts";
import {
	type HeldServer,
	localServers,
	refKey,
	serversOf,
} from "./worker/servers.ts";
import { skillsTool } from "./worker/skills-tool.ts";
import { TaskRun } from "./worker/task-run.ts";
import { tasksTool } from "./worker/tasks-tool.ts";
import { TOOL_NAMES } from "./worker/tool-parts.ts";

export default defineFacet((host, self) => {
	const files = new FileServers();
	let session: SessionId | undefined;
	let open: OpenHarness | undefined;
	let servers: readonly HeldServer[] = [];
	/** Each conversation drains its own notes from a server-wide counter. */
	const taken = new Map<string, number>();

	contribute(host, mcpPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[TOOL_NAMES.skills]: { alias: SKILLS_TOOL.name, exposure: "direct" },
			[TOOL_NAMES.events]: { alias: EVENTS_TOOL.name },
			[TOOL_NAMES.tasks]: { alias: TASKS_TOOL.name },
			[TOOL_NAMES.resources]: { alias: "mcp_resources" },
		});
	});
	self.contribute(ExternalSkillProviders, async (conversationId, context) => {
		const local = await localServers(servers, conversationId, context);
		return local.flatMap(({ part, use }) =>
			use.offers.value.skills
				? use.skills.value.map((skill) => ({
						source: `mcp:${part}`,
						name: skill.name,
						description: skill.description,
						loadHint: `${SKILLS_TOOL.name}({ action: "load", server: ${JSON.stringify(part)}, skill: ${JSON.stringify(skill.uri)} })`,
					}))
				: [],
		);
	});
	contribute(host, mcpPlugin.id("session"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		part.onLive(async () => {
			session = runtime.value.session;
		});
		part.on(part.registry(SessionHarness), (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: mcpPlugin.id("tasks"),
			tasks: [TaskRun],
			hooks: [
				hook(GenerationTask, {
					async beforeRequest({ messages }, api, context) {
						const conversation = conversationKey(api.conversationId);
						const noteKey = (ref: HeldServer["ref"]) =>
							JSON.stringify([conversation, refKey(ref)]);
						const local = await localServers(
							servers,
							api.conversationId,
							context,
						);
						context.abortSignal?.throwIfAborted();
						const telling = local.filter(
							(server) =>
								server.use.appNotes.value !==
								(taken.get(noteKey(server.ref)) ?? 0),
						);
						if (telling.length === 0 || !open || open.closing || !session)
							return;
						const owner = { session, conversation };
						const notes: string[] = [];
						for (const { part, ref, use } of telling) {
							const count = use.appNotes.value;
							const said = await use.takeAppNotes({ owner }, context);
							taken.set(noteKey(ref), count);
							notes.push(
								...said.map(({ tool, ...note }) =>
									appContext(part, tool, note),
								),
							);
						}
						if (notes.length === 0) return;
						const message = {
							role: "user" as const,
							content: notes.join("\n"),
							timestamp: api.now(),
						};
						await open.durable.commit(
							(tx) =>
								tx.appendEntry(AppNote, api.conversationId, {
									data: { servers: telling.map(({ part }) => part) },
									model: [message],
								}),
							context,
						);
						return { messages: [...messages, message] };
					},
				}),
			],
		}),
	]);

	thingHarness(self, McpServerKind, (things) => {
		servers = serversOf(things, files.servers());
		const followed: NativeWatchable<unknown>[] = servers.flatMap(
			({ follow, use }) => [
				...follow,
				use.tools,
				use.inputSchemas,
				use.outputSchemas,
				use.instructions,
				use.offers,
				use.skills,
			],
		);
		const offered = againAll(
			againWhen(followed, (value) => value),
			againWhen(
				servers.map(({ use }) => use.status),
				(status) => status.kind === "connecting" && status.problem === null,
			),
		);
		const again: NonNullable<HarnessPart["again"]> = (refresh) => {
			const stops = [offered(refresh), files.onChange(refresh)];
			return () => {
				for (const stop of stops) stop();
			};
		};
		const ready = (context: Context) => files.ready(context);
		if (servers.length === 0) return { again, ready };
		const current = servers;
		return {
			tools: [
				...serverTools(current),
				resourcesTool(current),
				tasksTool(),
				...(current.some(({ use }) => use.offers.value.skills)
					? [skillsTool(current)]
					: []),
				...(current.some(({ use }) => use.offers.value.events)
					? [
							eventsTool(current, () => {
								if (!session) throw new Error("The session isn't ready yet");
								return session;
							}),
						]
					: []),
			],
			// Scripts wait for the tools of a server that is still connecting for the first time.
			namespaces: current
				.filter(
					({ use }) =>
						use.tools.value.length === 0 &&
						use.status.value.kind === "connecting" &&
						use.status.value.problem === null,
				)
				.map((server) => ({ ...namespaceOf(server), pending: true })),
			again,
			ready,
		};
	});
	thingTools(self, McpServerKind, KIND_TOOLS);
	thingTools(
		self,
		McpFilesKind,
		filesTools(files, () => session),
	);
	thingHarness(self, McpFilesKind, (things) => {
		// The nearest applies alone.
		const nearest = things.at(-1);
		const read = withTicks(nearest?.ref, "read");
		files.use(
			nearest && read
				? {
						thing: nearest.thing,
						switches: {
							machineFile: read.machineFile.value,
							projectFile: read.projectFile.value,
						},
					}
				: undefined,
		);
		return read
			? { again: againWhen([read.machineFile, read.projectFile], (on) => on) }
			: {};
	});
	serveFileServers(host, files);
});
