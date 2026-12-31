import { randomBytes } from "node:crypto";
import type {
	AgentToolUpdateCallback,
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { detectExternalStartupBlocker, prepareAgyPrompt } from "./agy-ready.js";
import { resolveHarness, resolveRemoteHarness } from "./harness.js";
import {
	readExternalProcessIdentity,
	verifyExternalProcessIdentity,
	type ExternalHubController,
} from "./external-hub.js";
import {
	bootstrapInstructions,
	prepareExternalAssignment,
} from "./agy-board.js";
import { nativeAgentName } from "./agent-identity.js";
import {
	type AgentsParams,
	requiredAgentField as required,
	shouldBlockAgentSpawn,
} from "./agents-contract.js";
import {
	dispatchAgentWork,
	reportProgress,
	reserveAgentName,
	settlementResult,
	toolResult,
} from "./agents-work.js";
import type { AgentBoard } from "./board/host.js";
import { sessionPath } from "./core/agents.js";
import type { AgentFleet, ConnectedMachine } from "./fleet/index.js";
import {
	resolvePreparationDirectory,
	rollbackStartedAgent,
	startAgent,
} from "./launch.js";
import { attributeAgentPrompt } from "./messages/attribution.js";
import {
	loadAgentProfiles,
	prepareProfileMessage,
	profileAgentArgs,
	remotePiProfile,
} from "./profiles.js";
import { isDispatchRejected } from "./remote/shepherdr-peer.mjs";
import { requirePiPeer } from "./backend.js";
import type { SharedAgentContext } from "./shared-context.js";
import { prepareLaunchAncestry } from "./spawn-ancestry.js";
import { prepareSpawnOwnership } from "./spawn-ownership.js";

export async function spawnAgent(
	pi: ExtensionAPI,
	fleet: AgentFleet,
	runtime: ConnectedMachine,
	params: AgentsParams,
	signal: AbortSignal,
	onUpdate: AgentToolUpdateCallback<Record<string, unknown>>,
	sharedContext: SharedAgentContext,
	ctx: ExtensionContext,
	board: AgentBoard,
	externalHub: ExternalHubController,
) {
	const recordSpawn = prepareSpawnOwnership(pi, ctx, runtime);
	const boardThreadId =
		params.board_thread_id === undefined
			? undefined
			: required(params.board_thread_id, "board_thread_id");
	if (boardThreadId !== undefined) {
		await board.execute(
			ctx,
			{
				action: "read",
				thread: boardThreadId,
			},
			crypto.randomUUID(),
		);
	}
	const remoteCore = !runtime.local && runtime.client.kind === "core";
	const profiles = await loadAgentProfiles({ includeModeOverlay: !remoteCore });
	const profileName = required(params.agent_type, "agent_type");
	const controller = profiles.get(profileName);
	if (!controller) {
		throw new Error(
			`unknown agent_type ${JSON.stringify(profileName)}; available: ${[...profiles.keys()].join(", ")}`,
		);
	}
	let profile = controller;
	if (remoteCore) {
		const peer = requirePiPeer(runtime.client);
		if (!peer.readRemoteProfile)
			throw new Error("Remote Core cannot read agent profiles");
		profile = remotePiProfile(
			controller,
			await peer.readRemoteProfile(profileName, signal),
		);
	} else if (profile.harness === "pi") {
		requirePiPeer(runtime.client);
	}
	const label = required(params.label, "label");
	const reservation = await reserveAgentName(runtime, label, params.name);
	const { name } = reservation;
	try {
		const placement = params.placement ?? "terminal";
		const workspace = params.workspace;
		const startParams = {
			name,
			label,
			placement,
			...(workspace ? { workspace } : {}),
			...(params.cwd ? { cwd: params.cwd } : {}),
		};
		const cwd = await resolvePreparationDirectory(
			startParams,
			runtime.fallbackCwd,
			runtime.resolveDirectory,
		);
		const input = required(params.message, "message");
		const message = await prepareProfileMessage(
			profile,
			{
				cwd,
				message: input,
				...(params.base ? { base: params.base } : {}),
			},
			{ targetLocal: runtime.local },
		);
		const attributedMessage = await attributeAgentPrompt(
			fleet.connected().client,
			ctx.sessionManager.getSessionId(),
			input.startsWith("/") ? input : message,
			"task",
			profile.prompt,
		);
		if (input.startsWith("/") && message !== input)
			attributedMessage.context = [attributedMessage.context, message]
				.filter(Boolean)
				.join("\n\n");
		if (boardThreadId !== undefined)
			attributedMessage.context = [
				attributedMessage.context,
				`Task context: board({action:"read",thread:${JSON.stringify(boardThreadId)}}). Subscribe to the thread to follow replies.`,
				board.swarm?.thread === boardThreadId
					? "Swarm: share decisions and blockers in that thread. Explicit notify wakes idle participants; use it only for needed action."
					: undefined,
			]
				.filter(Boolean)
				.join("\n\n");
		reportProgress(onUpdate, `Spawning ${label}`, {
			machine: runtime.machine,
			name,
			profile: profile.name,
			status: "starting",
		});
		const agentArgs = profileAgentArgs(profile);
		const blocking = shouldBlockAgentSpawn(profile.blocking, params.blocking);
		if (profile.harness !== "pi") {
			const externalHarness = profile.harness;
			const remoteRex = !runtime.local && runtime.client.kind === "rex";
			if (blocking || input.startsWith("/"))
				throw new Error(
					"External workers require a non-blocking task without Pi commands",
				);
			if (!runtime.local && !remoteRex)
				throw new Error(
					"External workers on remote machines are supported on Rex hosts with a reachable Agent Comms Hub only",
				);
			const backend = runtime.client.kind;
			const spawnSessionId = ctx.sessionManager.getSessionId();
			const initialBoardServer = board.serverEnabled(ctx);
			if (boardThreadId !== undefined && !initialBoardServer) {
				throw new Error("External Board threads require server Board mode");
			}
			if (initialBoardServer) {
				const boardState = board.state(ctx);
				if (boardState.status !== "ready") {
					throw new Error(boardState.reason ?? "Shared Board unavailable");
				}
			}
			const resolvedHub = await externalHub.resolveSpawnHub(
				ctx,
				remoteRex
					? {
							id: runtime.machine,
							...(runtime.label ? { label: runtime.label } : {}),
							...(runtime.aliases ? { aliases: runtime.aliases } : {}),
							...(runtime.catalogIds ? { catalogIds: runtime.catalogIds } : {}),
						}
					: undefined,
				signal,
			);
			const assertLinkConsistency = () => {
				if (ctx.sessionManager.getSessionId() !== spawnSessionId) {
					throw new Error(
						"Parent session changed before external worker launch; retry after it settles.",
					);
				}
				if (board.serverEnabled(ctx) !== initialBoardServer) {
					throw new Error(
						"Board mode changed during external worker launch; retry with the current mode.",
					);
				}
			};
			assertLinkConsistency();
			const workerId = crypto.randomUUID();
			const claudeSessionId =
				profile.harness === "claude" ? crypto.randomUUID() : undefined;
			const requiredHubId = initialBoardServer
				? resolvedHub.recordMeta.hubId
				: undefined;
			const requiredBoardId = initialBoardServer
				? resolvedHub.recordMeta.boardId
				: undefined;
			if (initialBoardServer && (!requiredHubId || !requiredBoardId)) {
				throw new Error(
					"Board-linked external workers require a verified Hub ID and Board ID before launch.",
				);
			}
			if (initialBoardServer && requiredHubId && requiredBoardId)
				board.pinHub(ctx, requiredHubId, requiredBoardId);
			const hookProofNonce = initialBoardServer
				? randomBytes(16).toString("hex")
				: undefined;
			const mcpProofNonce = initialBoardServer
				? randomBytes(16).toString("hex")
				: undefined;
			let harness: Awaited<ReturnType<typeof resolveHarness>>;
			if (remoteRex) {
				if (resolvedHub.envConfig.mode !== "http") {
					throw new Error(
						"Remote external workers require an HTTP Agent Comms Hub.",
					);
				}
				harness = resolveRemoteHarness(
					profile,
					cwd,
					{
						...(resolvedHub.envConfig.url
							? { url: resolvedHub.envConfig.url }
							: {}),
						...(resolvedHub.envConfig.hubId
							? { hubId: resolvedHub.envConfig.hubId }
							: {}),
						...(resolvedHub.envConfig.boardId
							? { boardId: resolvedHub.envConfig.boardId }
							: {}),
						...(hookProofNonce ? { proof: hookProofNonce } : {}),
						...(resolvedHub.envConfig.allowLoopback
							? { allowLoopback: true }
							: {}),
					},
					claudeSessionId,
				);
			} else {
				harness = await resolveHarness(
					profile,
					cwd,
					resolvedHub.envConfig.mode === "http"
						? {
								...resolvedHub.envConfig,
								...(hookProofNonce ? { proof: hookProofNonce } : {}),
							}
						: resolvedHub.envConfig,
					claudeSessionId,
				);
			}
			assertLinkConsistency();
			const targetMachineId = runtime.local
				? fleet.localMachine()
				: runtime.machine;
			const assignment = await prepareExternalAssignment(
				pi,
				ctx,
				board,
				name,
				profile.harness,
				backend,
				targetMachineId,
				boardThreadId,
			);
			assertLinkConsistency();
			const linkedThread = assignment.thread;
			const linked = linkedThread !== undefined;
			if (linked !== initialBoardServer) {
				throw new Error(
					"Board link state changed during assignment preparation; retry with the current mode.",
				);
			}
			const buildFullAssignmentBody = () =>
				[
					profile.prompt &&
						"<initial_worker_profile>\n" +
							profile.prompt +
							"\n</initial_worker_profile>",
					attributedMessage.sender,
					'<herdr_coordination worker_id="' +
						workerId +
						'">\n' +
						assignment.instructions +
						"\n</herdr_coordination>",
					"<herdr_agent_task>\n" + message + "\n</herdr_agent_task>",
				]
					.filter(Boolean)
					.join("\n\n");
			const buildPrompt = (bindToken?: string) =>
				linkedThread !== undefined
					? '<herdr_coordination worker_id="' +
						workerId +
						'"' +
						(bindToken ? ' bind_token="' + bindToken + '"' : "") +
						' hub_id="' +
						requiredHubId +
						'" board_id="' +
						requiredBoardId +
						'" proof="' +
						hookProofNonce +
						'" thread_id="' +
						linkedThread +
						'">\n' +
						bootstrapInstructions({
							name,
							parent: spawnSessionId,
							harness: externalHarness,
							thread: linkedThread,
							mcpProof: mcpProofNonce!,
						}) +
						"\n</herdr_coordination>"
					: [
							profile.prompt &&
								"<initial_worker_profile>\n" +
									profile.prompt +
									"\n</initial_worker_profile>",
							attributedMessage.sender,
							'<herdr_coordination worker_id="' +
								workerId +
								'"' +
								(bindToken ? ' bind_token="' + bindToken + '"' : "") +
								">\n" +
								assignment.instructions +
								"\n</herdr_coordination>",
							"<herdr_agent_task>\n" + message + "\n</herdr_agent_task>",
						]
							.filter(Boolean)
							.join("\n\n");
			const claudePrompt = buildPrompt();
			if (harness.kind === "agy" && claudePrompt.includes("\x1b"))
				throw new Error(
					"AGY terminal prompts cannot contain escape characters",
				);
			const started = await startAgent(
				runtime.client,
				startParams,
				runtime.fallbackCwd,
				runtime.resolveDirectory,
				{
					signal,
					external:
						harness.kind === "agy"
							? harness
							: { ...harness, command: [...harness.command, claudePrompt] },
				},
			);
			let registeredBoardRef: string | undefined;
			let workerIdentity: Awaited<
				ReturnType<typeof readExternalProcessIdentity>
			>;
			let recordMeta: Parameters<typeof assignment.record>[3];
			const cleanupOwnWorker = async (
				reason: string,
				cause: unknown,
			): Promise<never> => {
				await externalHub
					.markWorkerExited(
						spawnSessionId,
						resolvedHub.target,
						workerId,
						reason,
						AbortSignal.timeout(5_000),
					)
					.catch(() => undefined);
				const ownProcessLive = await verifyExternalProcessIdentity(
					runtime.client,
					targetMachineId,
					started.id,
					{
						name,
						harness: externalHarness,
						pid: workerIdentity.pid,
						...(workerIdentity.createdMs !== undefined
							? { createdMs: workerIdentity.createdMs }
							: {}),
					},
					AbortSignal.timeout(5_000),
				).catch(() => false);
				if (ownProcessLive) {
					return rollbackStartedAgent(runtime.client, started, cause);
				}
				throw cause;
			};
			if (harness.kind === "agy") {
				reportProgress(
					onUpdate,
					linked
						? "Waiting for AGY model and Agent Comms"
						: "Waiting for AGY model",
					{ machine: runtime.machine, target: started.id, status: "starting" },
				);
				const submit = await prepareAgyPrompt(
					runtime.client,
					started,
					{
						model: harness.model,
						effort: harness.effort,
						cwd,
						hostLabel: runtime.label ?? runtime.machine,
					},
					linked,
					signal,
				).catch(async (error: unknown) => {
					return rollbackStartedAgent(runtime.client, started, error);
				});
				const identity = await readExternalProcessIdentity(
					runtime.client,
					started.id,
					signal,
				).catch(async (error: unknown) => {
					return rollbackStartedAgent(runtime.client, started, error);
				});
				workerIdentity = identity;
				const registered = await externalHub
					.registerSpawnedWorker(
						ctx,
						{
							hubTarget: resolvedHub.target,
							workerId,
							hostId: targetMachineId,
							backend,
							terminalId: started.id,
							identity,
							harness: "agy",
							name,
							...(resolvedHub.recordMeta.boardId
								? { boardId: resolvedHub.recordMeta.boardId }
								: {}),
							...(assignment.thread
								? { boardThreadId: assignment.thread }
								: {}),
						},
						signal,
					)
					.catch((error: unknown) =>
						rollbackStartedAgent(runtime.client, started, error),
					);
				if (
					linked &&
					registered.worker.board_id &&
					registered.worker.board_id !== requiredBoardId
				) {
					return cleanupOwnWorker(
						"Registered worker board mismatch before AGY prompt submission.",
						new Error(
							`Registered worker board (${registered.worker.board_id}) does not match expected board (${requiredBoardId})`,
						),
					);
				}
				registeredBoardRef = registered.worker.board_session_ref;
				recordMeta = {
					...resolvedHub.recordMeta,
					...(registered.worker.board_id
						? { boardId: registered.worker.board_id }
						: {}),
					...(registeredBoardRef
						? { boardSessionRef: registeredBoardRef }
						: {}),
				};
				if (
					board.serverEnabled(ctx) !== initialBoardServer ||
					!assignment.isCurrent() ||
					(linkedThread === undefined &&
						!assignment.record(started.id, workerId, identity, recordMeta))
				) {
					return cleanupOwnWorker(
						"Parent session branch or Board mode changed before AGY prompt submission.",
						new Error(
							"Parent session branch or Board mode changed before AGY prompt submission",
						),
					);
				}
				externalHub.syncBranchWorkers(ctx);
				const agyPrompt = buildPrompt(registered.bind_token);
				// After submission begins a transport failure cannot prove the task was rejected.
				await submit(agyPrompt).catch((error: unknown) => {
					const threadNote =
						assignment.thread !== undefined
							? ` (Board thread: ${assignment.thread})`
							: "";
					throw new Error(
						`AGY submission unconfirmed. Inspect ${started.id}${threadNote} before retrying: ${String(error)}`,
						{ cause: error },
					);
				});
			} else {
				const identity =
					started.processIdentity ??
					(await readExternalProcessIdentity(
						runtime.client,
						started.id,
						signal,
					).catch(() => undefined));
				if (!identity) {
					throw new Error(
						`Claude launched in ${started.id}, but process identity is unavailable; inspect the terminal before retrying`,
					);
				}
				workerIdentity = identity;
				const registered = await externalHub
					.registerSpawnedWorker(
						ctx,
						{
							hubTarget: resolvedHub.target,
							workerId,
							hostId: targetMachineId,
							backend,
							terminalId: started.id,
							identity,
							harness: "claude",
							harnessSessionId: harness.sessionId,
							name,
							...(resolvedHub.recordMeta.boardId
								? { boardId: resolvedHub.recordMeta.boardId }
								: {}),
							...(assignment.thread
								? { boardThreadId: assignment.thread }
								: {}),
						},
						signal,
					)
					.catch((error: unknown) => {
						throw new Error(
							`Claude launched in ${started.id}, but Hub registration failed (${String(error)}); inspect the terminal before retrying`,
							{ cause: error },
						);
					});
				if (
					linked &&
					registered.worker.board_id &&
					registered.worker.board_id !== requiredBoardId
				) {
					return cleanupOwnWorker(
						"Registered worker board mismatch during Claude spawn.",
						new Error(
							`Registered worker board (${registered.worker.board_id}) does not match expected board (${requiredBoardId})`,
						),
					);
				}
				registeredBoardRef = registered.worker.board_session_ref;
				recordMeta = {
					...resolvedHub.recordMeta,
					...(registered.worker.board_id
						? { boardId: registered.worker.board_id }
						: {}),
					...(registeredBoardRef
						? { boardSessionRef: registeredBoardRef }
						: {}),
				};
				if (
					board.serverEnabled(ctx) !== initialBoardServer ||
					!assignment.isCurrent() ||
					(linkedThread === undefined &&
						!assignment.record(started.id, workerId, identity, recordMeta))
				) {
					return cleanupOwnWorker(
						"Parent session branch or Board mode changed during Claude spawn.",
						new Error(
							"Parent session branch or Board mode changed during Claude spawn; worker not spawned",
						),
					);
				}
				externalHub.syncBranchWorkers(ctx);
			}
			let verifiedBoardRef: string | undefined;
			let assignmentDelivery: "wake_sent" | "queued" | undefined;
			if (linkedThread !== undefined) {
				reportProgress(
					onUpdate,
					"Verifying hook and MCP Board proof before releasing assignment",
					{ machine: runtime.machine, target: started.id, status: "starting" },
				);
				const verified = await externalHub
					.verifyBootstrapProof(
						ctx,
						{
							hubTarget: resolvedHub.target,
							workerId,
							boardId: requiredBoardId!,
							boardThreadId: linkedThread,
							hookProof: hookProofNonce!,
							mcpProof: mcpProofNonce!,
							...(registeredBoardRef
								? { initialSessionRef: registeredBoardRef }
								: {}),
							checkStartupBlocker: async (checkSignal) => {
								const { text } = await runtime.client.readTerminal(
									started.id,
									0,
									checkSignal,
									started.cleanup?.sessionId,
								);
								return detectExternalStartupBlocker(
									externalHarness,
									text,
									runtime.label ?? runtime.machine,
									cwd,
								);
							},
						},
						signal,
					)
					.catch((error: unknown) =>
						cleanupOwnWorker(
							"Bootstrap proof failed before assignment release.",
							error,
						),
					);
				verifiedBoardRef = verified.boardSessionRef;
				const current = board.state(ctx);
				const updatedMeta = {
					...recordMeta!,
					boardSessionRef: verifiedBoardRef,
				};
				if (
					ctx.sessionManager.getSessionId() !== spawnSessionId ||
					current.status !== "ready" ||
					current.identity?.kind !== "hub" ||
					current.identity.hubId !== verified.hubId ||
					current.identity.boardId !== verified.boardId ||
					!assignment.record(started.id, workerId, workerIdentity, updatedMeta)
				) {
					return cleanupOwnWorker(
						"Parent session branch or Board mode changed before releasing assignment.",
						new Error(
							"Parent session branch or Board mode changed before releasing assignment; assignment withheld",
						),
					);
				}
				externalHub.syncBranchWorkers(ctx);
				if (board.swarm?.thread === linkedThread) {
					board.swarm.join(linkedThread, {
						agent: verifiedBoardRef,
						name,
						role: profile.name,
						task: input,
						terminal: started.id,
						machine: runtime.machine,
						sessionFile: "",
						harness: externalHarness,
						workerId,
					});
				}
				// Once release begins, never roll back or replay on ambiguous transport failures.
				assignmentDelivery = await externalHub
					.releaseWithheldAssignment(
						ctx,
						{
							hubTarget: resolvedHub.target,
							runtime,
							target: started.id,
							assignment: {
								name,
								harness: externalHarness,
								workerId,
								direct: true,
								hubMode: updatedMeta.hubMode,
								...(updatedMeta.hubId ? { hubId: updatedMeta.hubId } : {}),
								...(updatedMeta.hubUrl ? { hubUrl: updatedMeta.hubUrl } : {}),
								...(updatedMeta.hubArchivePath
									? { hubArchivePath: updatedMeta.hubArchivePath }
									: {}),
								...(updatedMeta.boardId
									? { boardId: updatedMeta.boardId }
									: {}),
								boardSessionRef: verifiedBoardRef,
								pid: workerIdentity.pid,
								...(workerIdentity.createdMs !== undefined
									? { createdMs: workerIdentity.createdMs }
									: {}),
								thread: linkedThread,
							},
							workerId,
							body: buildFullAssignmentBody(),
						},
						signal,
					)
					.catch((error: unknown) => {
						throw new Error(
							`Assignment release unconfirmed for worker ${workerId} (${started.id}, thread ${linkedThread}). Do not replay blindly: ${String(error)}`,
							{ cause: error },
						);
					});
			}
			return toolResult({
				spawned: true,
				machine: runtime.machine,
				target: started.id,
				name,
				harness: profile.harness,
				status: "launched",
				...(assignment.thread !== undefined
					? { board_thread_id: assignment.thread }
					: {}),
				...(verifiedBoardRef ? { board_session_ref: verifiedBoardRef } : {}),
				...(assignmentDelivery
					? { assignment_delivery: assignmentDelivery }
					: {}),
				next: linked
					? "Hook and MCP Board proof verified; assignment released via Agent Comms inbox. Watch delivers Stop replies."
					: "Acceptance unconfirmed. Agent Comms Hub hooks deliver final replies. Send message or task for direct updates.",
			});
		}
		const relationship = sharedContext.spawns.prepareRelationship(
			ctx,
			runtime,
			agentArgs,
		);
		const sharing =
			profile.shareContext === false
				? undefined
				: await sharedContext.spawns.prepare(ctx, runtime, agentArgs);
		const boardBinding = await board.prepare(ctx, runtime, name, agentArgs, {
			required: boardThreadId !== undefined,
		});
		if (boardThreadId !== undefined && !boardBinding)
			throw new Error("Enable shared Board before spawning with a thread");
		const started = await startAgent(
			runtime.client,
			startParams,
			runtime.fallbackCwd,
			runtime.resolveDirectory,
			{
				agentArgs,
				signal,
				ancestry: await prepareLaunchAncestry(ctx, fleet, signal),
			},
		);
		let promptSubmissionStarted = false;
		let promptAccepted = false;
		let dispatch;
		let shared: { agentName?: string; warning?: string } | undefined;
		let boardShared: { agentName?: string; warning?: string } | undefined;
		let agentName: string | undefined;
		let relationshipWarning: string | undefined;
		let ownershipWarning: string | undefined;
		try {
			agentName = await nativeAgentName(runtime.client, started.agent, signal);
			relationshipWarning = (await relationship?.accept(started.agent))
				?.warning;
			boardShared = await boardBinding?.accept(started.agent, signal);
			if (
				boardThreadId !== undefined &&
				(!boardShared?.agentName || boardShared.warning)
			)
				throw new Error(
					boardShared?.warning ??
						"Worker cannot read the thread. Ask the user to enable Board in Agent Comms on the target and reload it",
				);
			shared = await sharing?.accept(started.agent);
			attributedMessage.context += `\n${await sharedContext.peerReplyContext(ctx, runtime, started.agent, signal)}`;
			dispatch = await dispatchAgentWork(
				runtime,
				started.agent,
				message,
				blocking,
				signal,
				onUpdate,
				async () => {
					promptSubmissionStarted = true;
					const receipt = await requirePiPeer(runtime.client).sendMessage(
						started.agent,
						attributedMessage,
					);
					promptAccepted = true;
					if (boardThreadId && boardShared?.agentName)
						board.swarm?.join(boardThreadId, {
							agent: boardShared.agentName,
							name,
							role: profile.name,
							task: input,
							terminal: started.agent.terminal_id,
							machine: runtime.machine,
							sessionFile: sessionPath(started.agent) ?? "",
						});
					try {
						await recordSpawn(started.agent, agentArgs, agentName, startParams);
					} catch {
						ownershipWarning =
							"Submitted. Ownership not saved; no automatic resume. Use the current target. Do not resend";
					}
					return receipt;
				},
				{ expectUserMessage: true },
			);
		} catch (error) {
			if (
				!promptAccepted &&
				(!promptSubmissionStarted || isDispatchRejected(error))
			) {
				return await rollbackStartedAgent(runtime.client, started, error);
			}
			if (!promptAccepted) {
				try {
					await recordSpawn(started.agent, agentArgs, agentName, startParams);
				} catch (ownershipError) {
					throw new AggregateError(
						[error, ownershipError],
						`Worker delivery unconfirmed; ownership not saved. Inspect ${runtime.machine}/${started.id} before resending`,
					);
				}
			}
			throw error;
		}
		return toolResult(
			{
				...(dispatch.command
					? {
							spawned: true,
							commandSubmitted: true,
							machine: runtime.machine,
							target: started.id,
							name,
						}
					: dispatch.settlement
						? {
								spawned: true,
								...settlementResult(runtime.machine, dispatch.settlement),
							}
						: {
								spawned: true,
								machine: runtime.machine,
								target: started.id,
								name,
								status: "working",
								next: "Completion and blockers reported automatically. No polling, timers or wait Promises",
							}),
				agent: agentName,
				...(boardBinding || sharing
					? {
							sharing: {
								board: !!boardShared?.agentName,
								context: !!shared?.agentName,
							},
						}
					: {}),
			},
			[
				dispatch.warning,
				boardShared?.warning,
				shared?.warning,
				relationshipWarning,
				ownershipWarning,
			]
				.filter(Boolean)
				.join("\n") || undefined,
		);
	} finally {
		reservation.release();
	}
}
