import { nativeAgentName } from "./agent-identity.js";
import type {
	ExternalAssignment as ExternalAgentAssignment,
	ExternalBackend,
} from "./agy-board.js";
import type { AgentsParams, READ_SOURCES } from "./agents-contract.js";
import { checkProcessState } from "./backend.js";
import type { AgentFleet, ConnectedMachine } from "./fleet/index.js";
import { type AgentProfile, loadAgentProfiles } from "./profiles.js";
import { controllerTerminalId, isRexSelected } from "./rex/env.js";
import type { AgentStatus, PaneInfo, SessionSnapshot } from "./types.js";

const MAX_LIST_ITEMS = 30;
const MAX_TERMINAL_READ_CHARS = 36_000;

function describeProfiles(profiles: Map<string, AgentProfile>) {
	return Object.fromEntries(
		[...profiles].map(([name, profile]) => [
			name,
			{
				description: profile.description,
				...(profile.harness === "pi" ? {} : { harness: profile.harness }),
				...(profile.blocking === undefined
					? {}
					: { blocking: profile.blocking }),
				...(profile.shareContext === undefined
					? {}
					: { share_context: profile.shareContext }),
			},
		]),
	);
}

export async function describeAgentsActions(
	boardAvailable = false,
	serverEnabled = false,
): Promise<Record<string, unknown>> {
	const profiles = await loadAgentProfiles();
	const rex = isRexSelected();
	return {
		call: 'Pass { action: "<name>", ...args } (or {} for actions and args)',
		commands:
			"commands:true lists slash commands+descriptions; target with optional machine→another session",
		actions: {
			list: "machine?",
			find: "query? status? machine?",
			focus:
				"target machine? voice? handoff? → move to a running session without assigning work",
			spawn:
				"agent_type label message name? machine? placement? workspace? cwd? base? blocking?" +
				(boardAvailable ? " board_thread_id?" : ""),
			send: "target message|task wait?: boolean (task only) machine?",
			watch: "target enabled: true|false machine?",
			sharing: boardAvailable
				? "target operation: attach|detach scope: context|board|both machine?"
				: "target operation: attach|detach scope: context machine?",
			read: "target machine? source=latest|visible|recent? lines?",
			reply: "target extension id message machine?",
		},
		rules: {
			read: "latest (default): last reply and pending extension messages. visible: screen. recent: scrollback. Use returned Notes path for shared findings",
			reply:
				"MUST use extension report/read template via reply, not send. Returns on acceptance without waiting for resumed work",
			...(rex
				? {
						machine:
							"Use list id or unique label; local or omitted→current host; list/find omitted→all. Remote Rex hosts support terminal inspection and Hub-connected external (AGY/Claude) workers; remote Pi workers require Herdr Core.",
					}
				: {
						machine:
							"Use list id or unique label; local or omitted→current host; list/find omitted→all",
						reconnect:
							"Core connected → selected remote reattaches. Login required → ask user to follow hc machine login instruction. Manual refresh → ask user to run /herdr in the controller session → Status → Refresh and reconnect",
					}),
			target:
				"target=agent session reference or terminal address; /root=live spawn root",
			resume:
				"send to owned closed worker→resume saved session; restore reporting unless disabled",
			placement: rex
				? "local Rex: terminal (default) or new_tab in the same session (omit workspace). Remote Rex: terminal (default), new_tab, or new_workspace (optional workspace session ID or label)"
				: "terminal (default), new_tab, new_workspace; new_tab needs space ID",
			...(boardAvailable
				? {
						board_thread_id: "Existing board thread→child read ref",
					}
				: {}),
			send: "message → blocker, ownership conflict or actionable handoff. No new supervision. Act first → report outcomes that affect peer work. Plans only for advance coordination. Skip acknowledgements, status-only updates, standby reminders. task → delegate and supervise. Active task → keep existing wait. Idle target → wake",
			external:
				"Local AGY or Claude (Core or Rex), plus remote Rex AGY/Claude via a reachable or tunneled Agent Comms Hub. Hub-connected workers report Stop turns by default; watch enabled:true|false toggles automatic Stop steering without affecting read latest, idle wake, direct messages, or explicit task completion (no replay on re-enable). Send task with optional wait:true requires explicit task_complete MCP tool or agent-comms task complete CLI call (Stop never settles tasks); single active generation per worker, no blind resend. No resume. Read visible/recent for terminal output.",
			external_board: serverEnabled
				? "Read latest gets the last turn. Use Board for shared discussion. Legacy Board routes post and read the thread."
				: "Server Board disabled: direct hooks and terminal reads only.",
			focus: "voice:true transfers the mic. handoff supplies arrival context",
			sharing:
				"Idle target only. context → Notes/history. Context detach → read-only counterpart checkpoints",
			completion:
				"Pi workers: spawn blocking:true or send task wait:true → wait for outcome. Spawn profile can override. Otherwise return on dispatch → automatic report. MUST NOT poll",
			watch:
				"Spawn, delegate or enabled:true → report subsequent work until disabled or closed. enabled:false → stop reports, not work",
			slash:
				"Leading / runs a target command. Own terminal: read or send one slash message per turn, runs after settlement unless aborted; no /quit. Close a finished worker with send /quit",
			reuse:
				"Keep each agent until task verified complete; corrections→same agent; next phase (e.g. exploration→implementation)→MAY ask same worker to switch roles via new_context({role}) in place to keep its notes/history instead of /quit+respawn. Unrelated task→new agent; reviews independent",
			...(profiles.has("general")
				? { general: "Only when requested or orchestrating" }
				: {}),
		},
		profiles: describeProfiles(profiles),
		advanced: {
			agents:
				"MUST use agents for every agent it lists, even when Herdr manuals show CLI alternatives",
			...(rex
				? { app: "Rex layout and terminal controls → rex --help" }
				: {
						core: "Agents it does not list (including messaging), processes and terminals, remote commands and files, machine setup → hc --skill",
						core_background:
							"hc run --bg → parent exit note unless notes off or --no-notify. Other work or end turn. No sleep, hc get/read loops or log checks for exit. hc wait only if exit/readiness blocks progress or needed result won't arrive by note",
						app: "Window layout (spaces, tabs, panes) → herdr-app --skill",
					}),
		},
	};
}

function labels(snapshot: SessionSnapshot) {
	return {
		panes: new Map(snapshot.panes.map((pane) => [pane.pane_id, pane.label])),
		tabs: new Map(snapshot.tabs.map((tab) => [tab.tab_id, tab.label])),
		workspaces: new Map(
			snapshot.workspaces.map((workspace) => [
				workspace.workspace_id,
				workspace.label,
			]),
		),
	};
}

function compactAgent(
	agent: PaneInfo,
	snapshot: SessionSnapshot,
	machine: string,
	monitored: boolean,
): Record<string, unknown> {
	const names = labels(snapshot);
	return {
		machine,
		target: agent.pane_id,
		...(agent.name ? { name: agent.name } : {}),
		...(agent.label || names.panes.get(agent.pane_id) || agent.title
			? { label: agent.label || names.panes.get(agent.pane_id) || agent.title }
			: {}),
		...(agent.title && (agent.label || names.panes.get(agent.pane_id))
			? { title: agent.title }
			: {}),
		status: agent.agent_status,
		cwd: agent.foreground_cwd ?? agent.cwd ?? null,
		...(agent.workspace_id
			? {
					workspace:
						names.workspaces.get(agent.workspace_id) ?? agent.workspace_id,
				}
			: {}),
		...(agent.tab_id
			? { tab: names.tabs.get(agent.tab_id) ?? agent.tab_id }
			: {}),
		monitored,
	};
}

function compactExternalAgent(
	pane: PaneInfo,
	assignment: ExternalAgentAssignment,
	snapshot: SessionSnapshot,
	machine: string,
	hasRequiredIdentity: boolean,
): Record<string, unknown> {
	const monitored = Boolean(
		assignment.direct && assignment.workerId && assignment.watched !== false,
	);
	const status: AgentStatus =
		assignment.task?.state === "active"
			? "working"
			: assignment.task?.state === "blocked"
				? "blocked"
				: assignment.task?.state === "done"
					? "done"
					: "unknown";
	return {
		...compactAgent(pane, snapshot, machine, monitored),
		name: assignment.name,
		harness: assignment.harness,
		status,
		...(assignment.task
			? {
					task: {
						id: assignment.task.taskId,
						state: assignment.task.state,
						...(assignment.task.delivery
							? { delivery: assignment.task.delivery }
							: {}),
					},
				}
			: {}),
		...(assignment.thread ? { board_thread_id: assignment.thread } : {}),
		capabilities: {
			read:
				assignment.direct || assignment.thread
					? ["visible", "recent", "latest"]
					: ["visible", "recent"],
			send:
				assignment.direct && assignment.workerId && hasRequiredIdentity
					? ["message", "task"]
					: assignment.direct && assignment.workerId
						? "message"
						: assignment.thread
							? "message"
							: false,
			route: assignment.direct
				? "hub"
				: assignment.thread
					? "board"
					: undefined,
			turn_notification: assignment.workerId ? "hub_stop_hook" : false,
			completion:
				assignment.direct && assignment.workerId && hasRequiredIdentity
					? "hub_task_complete"
					: false,
		},
	};
}

function compactUnassignedExternalAgent(
	pane: PaneInfo,
	harness: "agy" | "claude",
	snapshot: SessionSnapshot,
	machine: string,
): Record<string, unknown> {
	return {
		...compactAgent(pane, snapshot, machine, false),
		harness,
		capabilities: {
			read: ["visible", "recent"],
			send: false,
			turn_notification: false,
			completion: false,
		},
	};
}

function matchesAgent(
	agent: Record<string, unknown>,
	query: string | undefined,
	status: AgentStatus | undefined,
): boolean {
	if (status && agent["status"] !== status) return false;
	if (!query) return true;
	const normalize = (value: string) =>
		value
			.toLowerCase()
			.replace(/[-_\s]+/g, " ")
			.trim();
	const needle = normalize(query);
	return Object.values(agent)
		.filter((value) => typeof value === "string")
		.some((value) => normalize(value).includes(needle));
}

export async function listFleetAgents(
	fleet: AgentFleet,
	params: Pick<AgentsParams, "machine" | "query" | "status">,
	assignmentsFor: (
		machineId: string,
		backend: ExternalBackend,
		local: boolean,
	) => ReadonlyMap<string, ExternalAgentAssignment>,
): Promise<Record<string, unknown>> {
	const [profiles, machines] = await Promise.all([
		loadAgentProfiles(),
		fleet.snapshots(params.machine),
	]);
	const agents = (
		await Promise.all(
			machines.map(async (machine) => {
				if (!machine.snapshot) return [];
				const piAgents = machine.snapshot.agents.filter(
					(agent) =>
						agent.agent === "pi" &&
						(!machine.local || agent.terminal_id !== controllerTerminalId()),
				);
				const piResults = await Promise.all(
					piAgents.map(async (agent) => {
						const result = compactAgent(
							agent,
							machine.snapshot!,
							machine.id,
							machine.monitoredPaneIds?.has(agent.pane_id) ?? false,
						);
						try {
							result["agent"] = await nativeAgentName(
								fleet.connected(machine.id).client,
								agent,
							);
						} catch {
							// Older or unavailable receivers remain addressable by their terminal.
							result["identityUnavailable"] = true;
						}
						return result;
					}),
				);
				const externalResults: Record<string, unknown>[] = [];
				let connectedClient: ReturnType<AgentFleet["connected"]>["client"];
				try {
					connectedClient = fleet.connected(machine.id).client;
				} catch {
					return piResults.filter((agent) =>
						matchesAgent(agent, params.query, params.status),
					);
				}
				if (machine.local || connectedClient.kind === "rex") {
					const isPrimaryLocal = machine.id === "local";
					const hostId = isPrimaryLocal ? fleet.localMachine() : machine.id;
					const machineAssignments =
						isPrimaryLocal || !machine.local
							? assignmentsFor(hostId, connectedClient.kind, machine.local)
							: new Map<string, ExternalAgentAssignment>();
					const piTerminalIds = new Set(
						machine.snapshot.agents
							.filter((agent) => agent.agent === "pi")
							.map((agent) => agent.terminal_id),
					);
					const controllerId = controllerTerminalId();
					const externalCandidates: Array<{
						pane: PaneInfo;
						assignment?: ExternalAgentAssignment;
						harness: "agy" | "claude";
					}> = [];
					for (const pane of machine.snapshot.panes) {
						if (
							pane.agent === "pi" ||
							piTerminalIds.has(pane.terminal_id) ||
							(machine.local && pane.terminal_id === controllerId)
						) {
							continue;
						}
						const assignment = machineAssignments.get(pane.terminal_id);
						const durableHarness =
							pane.agent === "agy" || pane.agent === "claude"
								? pane.agent
								: undefined;
						if (assignment) {
							if (durableHarness && durableHarness !== assignment.harness)
								continue;
							externalCandidates.push({
								pane,
								assignment,
								harness: assignment.harness,
							});
						} else if (durableHarness) {
							externalCandidates.push({ pane, harness: durableHarness });
						}
					}
					const verified = await Promise.all(
						externalCandidates.map(async (candidate) => {
							const live =
								candidate.assignment?.pid !== undefined
									? (await checkProcessState(
											connectedClient,
											candidate.pane.terminal_id,
											{
												pid: candidate.assignment.pid,
												...(candidate.assignment.createdMs !== undefined
													? { createdMs: candidate.assignment.createdMs }
													: {}),
											},
											undefined,
											hostId,
										)) !== "exited"
									: (
											await connectedClient.probeProcess(
												candidate.pane.terminal_id,
												undefined,
												hostId,
											)
										).status !== "exited";
							return live ? candidate : undefined;
						}),
					);
					for (const item of verified) {
						if (!item) continue;
						externalResults.push(
							item.assignment
								? compactExternalAgent(
										item.pane,
										item.assignment,
										machine.snapshot,
										machine.id,
										connectedClient.hasRequiredProcessIdentity(item.assignment),
									)
								: compactUnassignedExternalAgent(
										item.pane,
										item.harness,
										machine.snapshot,
										machine.id,
									),
						);
					}
				}
				return [...piResults, ...externalResults].filter((agent) =>
					matchesAgent(agent, params.query, params.status),
				);
			}),
		)
	).flat();
	const workspaces = machines.flatMap((machine) =>
		(machine.snapshot?.workspaces ?? []).map((workspace) => ({
			machine: machine.id,
			id: workspace.workspace_id,
			label: workspace.label,
		})),
	);
	return {
		profiles: describeProfiles(profiles),
		machines: machines.map(
			({
				snapshot: _snapshot,
				monitoredPaneIds: _monitoredPaneIds,
				session: _session,
				target: _host,
				...machine
			}) => machine,
		),
		agents: agents.slice(0, MAX_LIST_ITEMS),
		workspaces: workspaces.slice(0, MAX_LIST_ITEMS),
		...(agents.length > MAX_LIST_ITEMS
			? { moreAgents: agents.length - MAX_LIST_ITEMS }
			: {}),
		...(workspaces.length > MAX_LIST_ITEMS
			? { moreWorkspaces: workspaces.length - MAX_LIST_ITEMS }
			: {}),
	};
}

export async function findFleetAgents(
	fleet: AgentFleet,
	params: Pick<AgentsParams, "machine" | "query" | "status">,
	assignmentsFor: (
		machineId: string,
		backend: ExternalBackend,
		local: boolean,
	) => ReadonlyMap<string, ExternalAgentAssignment>,
): Promise<Record<string, unknown>> {
	const listed = await listFleetAgents(fleet, params, assignmentsFor);
	return {
		agents: listed["agents"],
		...(listed["moreAgents"] === undefined
			? {}
			: { moreAgents: listed["moreAgents"] }),
	};
}

export async function readAgentTerminal(
	runtime: ConnectedMachine,
	panel: PaneInfo,
	source: Exclude<(typeof READ_SOURCES)[number], "latest">,
	lines: number,
): Promise<Record<string, unknown>> {
	const value = await runtime.client.readTerminal(
		panel.terminal_id,
		source === "visible" ? 0 : lines,
	);
	const truncated = value.text.length > MAX_TERMINAL_READ_CHARS;
	return {
		machine: runtime.machine,
		target: panel.pane_id,
		status: panel.agent_status,
		text: truncated
			? `…\n${value.text.slice(-MAX_TERMINAL_READ_CHARS)}`
			: value.text,
		...(truncated || value.truncated ? { truncated: true } : {}),
	};
}
