import {
	contribute,
	defineFacet,
	type NativeWatchable,
	type SessionId,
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
import { PccToolPresentation } from "./shared/tool-presentation.ts";
import { eventsTool } from "./worker/events-tool.ts";
import { KIND_TOOLS } from "./worker/kind-tools.ts";
import { resourcesTool } from "./worker/resources-tool.ts";
import { namespaceOf, serverTools } from "./worker/server-tools.ts";
import { type HeldServer, serversOf } from "./worker/servers.ts";
import { skillsTool } from "./worker/skills-tool.ts";
import { TaskRun } from "./worker/task-run.ts";
import { tasksTool } from "./worker/tasks-tool.ts";
import { TOOL_NAMES } from "./worker/tool-parts.ts";

export default defineFacet((host, self) => {
	let session: SessionId | undefined;
	let open: OpenHarness | undefined;
	let servers: readonly HeldServer[] = [];
	/** The app notes already taken, by server: asked for again only when there are new ones. */
	const taken = new Map<string, number>();

	contribute(host, mcpPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[TOOL_NAMES.skills]: { alias: SKILLS_TOOL.name, exposure: "direct" },
			[TOOL_NAMES.events]: { alias: EVENTS_TOOL.name },
			[TOOL_NAMES.tasks]: { alias: TASKS_TOOL.name },
		});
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
						const telling = servers.filter(
							({ held, use }) =>
								use.appNotes.value !== (taken.get(held.thing) ?? 0),
						);
						if (telling.length === 0 || !open || open.closing || !session)
							return;
						const owner = {
							session,
							conversation: conversationKey(api.conversationId),
						};
						const notes: string[] = [];
						for (const { held, part, use } of telling) {
							const count = use.appNotes.value;
							const said = await use.takeAppNotes({ owner }, context);
							taken.set(held.thing, count);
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
		servers = serversOf(things);
		const followed: NativeWatchable<unknown>[] = servers.flatMap(
			({ held, use }) => [
				held.ref.name,
				use.alias,
				use.inputSchemas,
				use.instructions,
				use.offers,
				use.skills,
			],
		);
		const again = againAll(
			againWhen(followed, (value) => value),
			againWhen(
				servers.map(({ use }) => use.status),
				(status) => status.kind === "connecting" && status.problem === null,
			),
		);
		if (servers.length === 0) return { again };
		const current = servers;
		return {
			tools: [
				...serverTools(current),
				resourcesTool(current),
				tasksTool(current),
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
		};
	});
	thingTools(self, McpServerKind, KIND_TOOLS);
});
