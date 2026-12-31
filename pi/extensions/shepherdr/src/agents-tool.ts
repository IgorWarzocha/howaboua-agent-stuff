import {
	defineTool,
	type ExtensionAPI,
	getMarkdownTheme,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { resolveNativeAgent } from "./agent-identity.js";
import {
	AgentsParameters,
	type AgentsToolRequest,
	type AgentsToolParams,
	parseAgentsRequest,
	requiredAgentField as required,
} from "./agents-contract.js";
import {
	describeAgentsActions,
	findFleetAgents,
	listFleetAgents,
	readAgentTerminal,
} from "./agents-discovery.js";
import { focusAgent } from "./agents-focus.js";
import { type ExternalBackend, externalAssignments } from "./agy-board.js";
import { requirePiPeer } from "./backend.js";
import {
	readExternalProcessIdentity,
	verifyExternalProcessIdentity,
	type ExternalHubController,
} from "./external-hub.js";
import { spawnAgent } from "./agents-spawn.js";
import {
	dispatchAgentWork,
	replyAgent,
	settlementResult,
	toolResult,
} from "./agents-work.js";
import type { AgentBoard } from "./board/host.js";
import { resolvePiAgent } from "./core/agents.js";
import type { AgentFleet } from "./fleet/index.js";
import { attributeAgentPrompt } from "./messages/attribution.js";
import type { createPeerCommands } from "./peer-commands.js";
import type { SharedAgentContext } from "./shared-context.js";
import { controllerTerminalId, hasCoreEnv, isRexSelected } from "./rex/env.js";
import { setChildSupervision } from "./spawn-ownership.js";
import type { SessionSnapshot } from "./types.js";
import { WorkerResumer } from "./worker-resume.js";

export function createAgentsTool(
	fleet: AgentFleet,
	sharedContext: SharedAgentContext,
	board: AgentBoard,
	pi: ExtensionAPI,
	commands: ReturnType<typeof createPeerCommands>,
	externalHub: ExternalHubController,
) {
	const resumer = new WorkerResumer(pi, fleet, board);
	return defineTool({
		name: "agents",
		label: "Shepherdr",
		description: "Delegate to Pi and external workers; {} lists action fields",
		promptGuidelines: [
			"agents: MUST use for every local or remote agent it lists. Report its blockers instead of bypassing via hc or shell",
			...(hasCoreEnv()
				? [
						"agents: Agents it does not list (including messaging), other terminals and remote machine tools → hc --skill. Window layout → herdr-app --skill",
					]
				: []),
		],
		parameters: AgentsParameters,
		prepareArguments: parseAgentsRequest,
		executionMode: "parallel",
		async execute(_toolCallId, input: AgentsToolParams, signal, onUpdate, ctx) {
			const params = parseAgentsRequest(input);
			const executionSignal = signal ?? new AbortController().signal;
			const update = onUpdate ?? (() => undefined);
			if (params.action === undefined && !params.commands) {
				return toolResult(
					await describeAgentsActions(
						board.enabled(ctx),
						board.serverEnabled(ctx),
					),
				);
			}
			if (params.commands && params.target === undefined)
				return toolResult({ commands: commands.available("local") });
			const foreignAddress =
				params.target &&
				(isRexSelected()
					? /^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(params.target)
					: params.target.startsWith("block:"));
			const machine = await fleet.prepareSelectedMachine(
				params.machine ??
					(foreignAddress
						? fleet
								.statuses()
								.find((entry) => entry.local && entry.id !== "local")?.id
						: undefined),
				executionSignal,
			);
			const assignmentsFor = (
				machineId: string,
				backend: ExternalBackend,
				local: boolean,
			) => externalAssignments(ctx, backend, machineId, local);
			if (params.action === "list" || params.action === "find") {
				const discover =
					params.action === "list" ? listFleetAgents : findFleetAgents;
				return toolResult(
					await discover(
						fleet,
						machine === undefined ? params : { ...params, machine },
						assignmentsFor,
					),
				);
			}

			let runtime = fleet.connected(machine);
			if (params.action === "spawn") {
				if (runtime.local && runtime.machine !== "local")
					throw new Error("Spawn from a controller in the destination backend");
				return spawnAgent(
					pi,
					fleet,
					runtime,
					params,
					executionSignal,
					update,
					sharedContext,
					ctx,
					board,
					externalHub,
				);
			}

			let target = required(params.target, "target");
			const outgoing =
				params.action === "send"
					? {
							text: required(
								params.task ?? params.message,
								params.task === undefined ? "message" : "task",
							),
							delegate: params.task !== undefined,
							wait: params.wait === true,
						}
					: undefined;
			const parentSessionId = ctx.sessionManager.getSessionId();
			const verifyLiveExternal = async (
				terminal: string,
				entry: NonNullable<ReturnType<ReturnType<typeof assignments>["get"]>>,
				snapshot: SessionSnapshot,
				localMachine: string,
			) => {
				const piTerminalIds = new Set(
					snapshot.agents
						.filter((agent) => agent.agent === "pi")
						.map((agent) => agent.terminal_id),
				);
				const pane = snapshot.panes.find(
					(item) => item.terminal_id === terminal,
				);
				if (
					!pane ||
					pane.agent === "pi" ||
					(pane.agent != null && pane.agent !== entry.harness) ||
					piTerminalIds.has(terminal) ||
					(runtime.local && terminal === controllerTerminalId())
				)
					return false;
				return entry.pid !== undefined
					? verifyExternalProcessIdentity(
							runtime.client,
							localMachine,
							terminal,
							entry,
							executionSignal,
						)
					: readExternalProcessIdentity(
							runtime.client,
							terminal,
							executionSignal,
						).then(
							() => true,
							(error: unknown) => {
								if (executionSignal.aborted) throw error;
								return false;
							},
						);
			};

			const runtimeMachineId = () =>
				runtime.machine === "local" ? fleet.localMachine() : runtime.machine;
			const assignments = () =>
				assignmentsFor(runtimeMachineId(), runtime.client.kind, runtime.local);
			let assignment =
				runtime.machine === "local" ||
				(!runtime.local && runtime.client.kind === "rex")
					? assignments().get(target)
					: undefined;
			if (
				!assignment &&
				(runtime.machine === "local" ||
					(!runtime.local && runtime.client.kind === "rex")) &&
				target !== "/root" &&
				!target.startsWith("/")
			) {
				const targetMachine = runtimeMachineId();
				const nameMatches = [...assignments()].filter(
					([, entry]) => entry.name === target,
				);
				if (nameMatches.length > 0) {
					const snapshot = await runtime.client.snapshot();
					if (ctx.sessionManager.getSessionId() !== parentSessionId)
						throw new Error(
							"Parent session branch changed; retry after it settles",
						);
					const piMatches = snapshot.agents.some(
						(agent) =>
							agent.agent === "pi" &&
							(agent.name === target || agent.terminal_id === target),
					);
					const checked = await Promise.all(
						nameMatches.map(async ([terminal, entry]) =>
							(await verifyLiveExternal(
								terminal,
								entry,
								snapshot,
								targetMachine,
							))
								? ([terminal, entry] as const)
								: undefined,
						),
					);
					const currentAssignments = assignments();
					if (ctx.sessionManager.getSessionId() !== parentSessionId)
						throw new Error(
							"Parent session branch changed; retry after it settles",
						);
					const liveMatches = checked.filter(
						(
							match,
						): match is readonly [string, NonNullable<typeof assignment>] => {
							if (!match) return false;
							const [terminal, entry] = match;
							return (
								currentAssignments.get(terminal)?.workerId === entry.workerId &&
								currentAssignments.get(terminal)?.name === entry.name
							);
						},
					);
					if (piMatches && liveMatches.length > 0)
						throw new Error(
							`Agent name ${JSON.stringify(target)} is ambiguous between a live Pi session and an external worker; use an exact terminal target`,
						);
					if (!piMatches) {
						if (liveMatches.length > 1)
							throw new Error(
								`External worker name ${JSON.stringify(target)} is ambiguous; use its terminal target`,
							);
						if (liveMatches.length === 1) {
							[target, assignment] = liveMatches[0]!;
						} else {
							const allowDeadFallback =
								(params.action === "read" &&
									(!params.source || params.source === "latest")) ||
								(params.action === "watch" && params.enabled !== true);
							if (allowDeadFallback) {
								const freshNameMatches = [...currentAssignments].filter(
									([, entry]) => entry.name === target,
								);
								if (freshNameMatches.length > 1)
									throw new Error(
										`External worker name ${JSON.stringify(target)} is ambiguous; use its terminal target`,
									);
								if (freshNameMatches.length === 1)
									[target, assignment] = freshNameMatches[0]!;
							}
						}
					}
				}
			}
			if (assignment) {
				const { thread, name } = assignment;
				if (params.action === "watch") {
					if (!assignment.direct || !assignment.workerId)
						throw new Error(
							"Watch is supported for Hub-connected external workers only.",
						);
					const expectedWorkerId = assignment.workerId;
					const enabled = params.enabled === true;
					const targetMachine = runtimeMachineId();
					if (enabled) {
						const snapshot = await runtime.client.snapshot();
						const live = await verifyLiveExternal(
							target,
							assignment,
							snapshot,
							targetMachine,
						);
						if (!live)
							throw new Error(
								`External worker ${target} is not live or failed identity verification`,
							);
					}
					const current = assignments().get(target);
					if (
						ctx.sessionManager.getSessionId() !== parentSessionId ||
						!current ||
						!current.direct ||
						current.workerId !== expectedWorkerId
					)
						throw new Error(
							"External worker is no longer active on this session branch",
						);
					await externalHub.setWatch(
						ctx,
						runtime,
						current,
						enabled,
						executionSignal,
					);
					return toolResult({
						watched: enabled,
						machine: runtime.machine,
						target,
						name,
						next: enabled
							? "Automatic Stop reports enabled. No replay of suppressed turns."
							: "Automatic Stop reports disabled. read latest, idle wake, and direct messages remain available.",
					});
				}
				if (params.action !== "read" && !outgoing)
					throw new Error(
						"External workers support terminal reads, watch toggles, and linked messages only.",
					);
				if (
					params.action === "read" &&
					params.source &&
					params.source !== "latest"
				)
					return toolResult(
						await readAgentTerminal(
							runtime,
							{ terminal_id: target, pane_id: target, agent_status: "unknown" },
							params.source,
							params.lines ?? 40,
						),
					);
				if (outgoing && outgoing.text.startsWith("/"))
					throw new Error(
						"Use message for an external update. No Pi commands.",
					);
				if (outgoing && outgoing.delegate) {
					if (!assignment.direct || !assignment.workerId) {
						throw new Error(
							"External workers without Hub hooks support send message (via Board thread) and terminal reads, not send task.",
						);
					}
					return toolResult(
						await externalHub.sendTask(
							ctx,
							runtime,
							target,
							assignment,
							outgoing.text,
							outgoing.wait,
							executionSignal,
						),
					);
				}
				if (outgoing && assignment.direct && assignment.workerId) {
					const status = await externalHub.sendMessage(
						ctx,
						runtime,
						target,
						assignment,
						outgoing.text,
						executionSignal,
					);
					return toolResult({
						machine: runtime.machine,
						target,
						status,
						next:
							status === "wake_sent"
								? "Idle worker prompted. Receipt unconfirmed."
								: "Queued in Agent Comms Hub for the next worker hook. No terminal input sent.",
					});
				}
				if (!outgoing && assignment.direct && assignment.workerId)
					return toolResult({
						machine: runtime.machine,
						target,
						reply: await externalHub.readLatest(
							ctx,
							assignment,
							target,
							executionSignal,
						),
						board_thread_id: thread,
					});
				if (!thread || !board.serverEnabled(ctx))
					throw new Error(
						"No active server Board link. Read the visible or recent terminal instead.",
					);
				const result = await board.execute(
					ctx,
					outgoing
						? { action: "reply", thread, text: name + ": " + outgoing.text }
						: { action: "read", thread },
					crypto.randomUUID(),
				);
				return toolResult({
					target,
					board_thread_id: thread,
					...(outgoing
						? {
								status: "posted",
								next: "Posted to the shared thread. Receipt is unconfirmed. Idle workers do not wake.",
							}
						: {}),
					result,
				});
			}
			if (
				params.action === "read" &&
				params.source &&
				params.source !== "latest" &&
				!target.startsWith("/")
			) {
				if (!runtime.local && runtime.client.kind === "rex") {
					const live = await runtime.client.getLiveTerminal(
						target,
						executionSignal,
					);
					if (live === "closed") {
						throw new Error(
							`No live Rex terminal matches ${JSON.stringify(target)} on ${runtime.machine}`,
						);
					}
					return toolResult(
						await readAgentTerminal(
							runtime,
							live,
							params.source,
							params.lines ?? 40,
						),
					);
				}
			}
			if (!runtime.client.piPeer) {
				requirePiPeer(runtime.client);
			}
			if (
				params.action === "read" &&
				params.source &&
				params.source !== "latest" &&
				runtime.local &&
				!target.startsWith("/")
			) {
				const snapshot = await runtime.client.snapshot();
				const hostId =
					runtime.machine === "local" ? fleet.localMachine() : runtime.machine;
				const exactExternal = snapshot.panes.find(
					(pane) =>
						(pane.agent === "agy" || pane.agent === "claude") &&
						pane.terminal_id === target,
				);
				let externalPane =
					exactExternal &&
					(
						await runtime.client.probeProcess(
							exactExternal.terminal_id,
							executionSignal,
							hostId,
						)
					).status !== "exited"
						? exactExternal
						: undefined;
				if (!externalPane) {
					const piMatches = snapshot.agents.some(
						(agent) =>
							agent.agent === "pi" &&
							(agent.name === target || agent.terminal_id === target),
					);
					const piExact = snapshot.agents.some(
						(agent) => agent.agent === "pi" && agent.terminal_id === target,
					);
					const nameExternal = snapshot.panes.filter(
						(pane) =>
							(pane.agent === "agy" || pane.agent === "claude") &&
							pane.name === target,
					);
					if (!piExact && nameExternal.length > 0) {
						const liveNameExternal = (
							await Promise.all(
								nameExternal.map(async (pane) =>
									(
										await runtime.client.probeProcess(
											pane.terminal_id,
											executionSignal,
											hostId,
										)
									).status !== "exited"
										? pane
										: undefined,
								),
							)
						).filter(
							(pane): pane is NonNullable<typeof pane> => pane !== undefined,
						);
						if (piMatches && liveNameExternal.length > 0)
							throw new Error(
								`Agent name ${JSON.stringify(target)} is ambiguous between a live Pi session and an external worker; use an exact terminal target`,
							);
						if (liveNameExternal.length > 1)
							throw new Error(
								`External worker name ${JSON.stringify(target)} is ambiguous; use its terminal target`,
							);
						externalPane = liveNameExternal[0];
					}
				}
				if (externalPane) {
					return toolResult(
						await readAgentTerminal(
							runtime,
							externalPane,
							params.source,
							params.lines ?? 40,
						),
					);
				}
			}
			const owned =
				outgoing &&
				target !== "/root" &&
				!(runtime.local && runtime.machine !== "local")
					? await resumer.resolve(
							ctx,
							target,
							machine,
							executionSignal,
							!/^\/quit(?:\s|$)/.test(outgoing.text),
						)
					: undefined;
			if (owned) {
				runtime = owned.runtime;
				target = owned.panel.pane_id;
			}
			if (target === "/root") {
				const root = await sharedContext.resolveRoot(
					ctx,
					machine,
					executionSignal,
				);
				runtime = root.runtime;
				target = root.target;
			} else if (target.startsWith("/") && !target.slice(1).includes("/")) {
				const native = await resolveNativeAgent(
					fleet,
					target,
					machine,
					executionSignal,
				);
				runtime = native.runtime;
				target = native.panel.pane_id;
			}
			if (
				runtime.local &&
				runtime.machine !== "local" &&
				(params.action === "focus" || params.action === "sharing")
			)
				throw new Error(
					"Focus and sharing require the controller's own local backend",
				);
			if (params.action === "focus") {
				executionSignal.throwIfAborted();
				return toolResult(
					await focusAgent(
						pi,
						ctx,
						fleet,
						runtime,
						target,
						params.voice ?? false,
						params.handoff,
					),
				);
			}
			if (params.action === "watch" && !params.enabled) {
				const record = runtime.monitor
					.list()
					.find((agent) => agent.paneId === target || agent.name === target);
				if (!record) {
					return toolResult({
						watched: false,
						machine: runtime.machine,
						target,
					});
				}
				await runtime.monitor.unwatch(record.paneId);
				setChildSupervision(
					pi,
					ctx,
					runtime.machine === "local" ? fleet.localMachine() : runtime.machine,
					{ pane_id: record.paneId },
					false,
				);
				return toolResult({
					watched: false,
					machine: runtime.machine,
					target: record.paneId,
				});
			}

			const panel =
				owned?.panel ?? (await resolvePiAgent(runtime.client, target));
			const current =
				runtime.local && panel.terminal_id === controllerTerminalId();
			if (current && !params.commands && params.action !== "read") {
				if (!outgoing || outgoing.delegate || !outgoing.text.startsWith("/"))
					throw new Error(
						"Self accepts reads and slash commands via message, not tasks or supervision",
					);
				executionSignal.throwIfAborted();
				commands.queueSelf(outgoing.text, ctx);
				return toolResult({
					target: panel.terminal_id,
					machine: runtime.machine,
					status: "queued",
					next: "Runs after this turn unless aborted",
				});
			}
			if (params.commands) {
				return toolResult({
					machine: runtime.machine,
					target: panel.pane_id,
					commands: current
						? commands.available("local")
						: await requirePiPeer(runtime.client).commands(panel),
				});
			}
			if (params.action === "sharing") {
				return toolResult(
					await sharedContext.attachment[params.operation](
						ctx,
						runtime,
						panel,
						{
							context: params.scope !== "board",
							board: params.scope !== "context",
						},
						executionSignal,
					),
				);
			}
			if (params.action === "watch") {
				await runtime.monitor.watch(panel);
				setChildSupervision(
					pi,
					ctx,
					runtime.machine === "local" ? fleet.localMachine() : runtime.machine,
					panel,
					true,
				);
				return toolResult({
					watched: true,
					machine: runtime.machine,
					target: panel.pane_id,
					next: "Completion and blockers reported automatically. Do not poll",
				});
			}
			if (params.action === "read") {
				const source = params.source ?? "latest";
				if (source !== "latest") {
					return toolResult(
						await readAgentTerminal(runtime, panel, source, params.lines ?? 40),
					);
				}
				const view = await runtime.monitor.view(panel);
				return toolResult({
					machine: runtime.machine,
					target: panel.pane_id,
					status: panel.agent_status,
					...(view.assistant
						? { reply: view.assistant.text }
						: { reply: null }),
					...(view.extensionMessages
						? { extensionMessages: view.extensionMessages }
						: {}),
				});
			}
			if (outgoing) {
				const { text: message, delegate, wait } = outgoing;
				const attributedMessage = await attributeAgentPrompt(
					fleet.connected().client,
					ctx.sessionManager.getSessionId(),
					message,
					delegate ? "task" : "message",
				);
				attributedMessage.context = [
					attributedMessage.context,
					await sharedContext.peerReplyContext(
						ctx,
						runtime,
						panel,
						executionSignal,
					),
				]
					.filter(Boolean)
					.join("\n");
				if (!delegate && !owned?.restoreSupervision) {
					executionSignal.throwIfAborted();
					const receipt = await requirePiPeer(runtime.client).sendMessage(
						panel,
						attributedMessage,
					);
					if (!receipt.command)
						runtime.monitor.noteMessage(panel.pane_id, message);
					return toolResult({
						sent: true,
						...(owned?.resumed ? { resumed: true } : {}),
						...(receipt.command ? { commandSubmitted: true } : {}),
						machine: runtime.machine,
						target: panel.pane_id,
					});
				}
				const dispatch = await dispatchAgentWork(
					runtime,
					panel,
					message,
					wait,
					executionSignal,
					update,
					() =>
						requirePiPeer(runtime.client).sendMessage(panel, attributedMessage),
					{
						expectUserMessage: true,
					},
				);
				if (!delegate)
					return toolResult(
						{
							sent: true,
							...(owned?.resumed ? { resumed: true } : {}),
							...(dispatch.command ? { commandSubmitted: true } : {}),
							machine: runtime.machine,
							target: panel.pane_id,
						},
						dispatch.warning,
					);
				return toolResult(
					{
						...(owned?.resumed ? { resumed: true } : {}),
						...(dispatch.command
							? {
									commandSubmitted: true,
									machine: runtime.machine,
									target: panel.pane_id,
								}
							: dispatch.settlement
								? {
										delegated: true,
										...settlementResult(runtime.machine, dispatch.settlement),
									}
								: {
										delegated: true,
										machine: runtime.machine,
										target: panel.pane_id,
										status: "working",
										next: "Completion and blockers reported automatically. Do not poll",
									}),
					},
					dispatch.warning,
				);
			}
			if (params.action === "reply") {
				return replyAgent(runtime, panel, params, executionSignal, update);
			}
			throw new Error(`unsupported action ${params.action}`);
		},
		renderCall(args, theme, context) {
			let params: AgentsToolRequest | undefined;
			try {
				params = parseAgentsRequest(args);
			} catch {
				params = undefined;
			}
			const actionRequest = params?.action === undefined ? undefined : params;
			const identity =
				params?.target ??
				actionRequest?.label ??
				actionRequest?.name ??
				actionRequest?.agent_type ??
				"";
			const label =
				params?.action ??
				(params?.commands ? "commands" : params ? "actions" : "request");
			const title = new Text(
				theme.fg(
					context && "isBlocked" in context && context.isBlocked === true
						? "warning"
						: "toolTitle",
					theme.bold(`agents ${label}`),
				) + (identity ? theme.fg("muted", ` · ${identity}`) : ""),
				0,
				0,
			);
			const message =
				actionRequest?.task ?? actionRequest?.message ?? actionRequest?.handoff;
			if (!context?.expanded || !message) return title;
			const container = new Container();
			container.addChild(title);
			container.addChild(new Spacer(1));
			container.addChild(new Text(message, 0, 0));
			return container;
		},
		renderResult(toolResult, options, theme, context) {
			if (context.isError) {
				const error = toolResult.content
					.filter((item) => item.type === "text")
					.map((item) => item.text)
					.join("\n");
				return new Text(
					theme.fg("error", error || "Agent request failed"),
					0,
					0,
				);
			}
			const details =
				typeof toolResult.details === "object" && toolResult.details !== null
					? (toolResult.details as Record<string, unknown>)
					: {};
			const state =
				typeof details["status"] === "string"
					? details["status"]
					: details["sent"] === true
						? "sent"
						: details["spawned"] === true
							? "spawned"
							: "done";
			const target =
				typeof details["name"] === "string"
					? details["name"]
					: typeof details["target"] === "string"
						? details["target"]
						: "";
			const title = new Text(
				theme.fg(
					state === "blocked"
						? "warning"
						: state === "working"
							? "accent"
							: "success",
					[target, state].filter(Boolean).join(" · "),
				),
				0,
				0,
			);
			if (!options.expanded) return title;
			const reply =
				typeof details["reply"] === "string" ? details["reply"] : undefined;
			const informational = Object.fromEntries(
				Object.entries(details).filter(([key]) => key !== "reply"),
			);
			if (!reply && Object.keys(informational).length === 0) {
				return title;
			}
			const container = new Container();
			container.addChild(title);
			if (Object.keys(informational).length > 0) {
				container.addChild(new Spacer(1));
				container.addChild(
					new Text(JSON.stringify(informational, null, 2), 0, 0),
				);
			}
			if (reply) {
				container.addChild(new Spacer(1));
				container.addChild(new Markdown(reply, 0, 0, getMarkdownTheme()));
			}

			return container;
		},
	});
}
