import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { compile, obj, str } from "@earendil-works/pi-schema";
import { boardSessionRef } from "@howaboua/agent-comms-core";
import type {
	BoardIdentity,
	BoardJoinResult as RuntimeBoardJoinResult,
	BoardRuntimeState,
} from "@howaboua/pi-agent-comms/integration";
import type { BoardRuntime } from "@howaboua/pi-agent-comms/runtime";
import { nativeAgentName } from "../agent-identity.js";
import { sessionPath } from "../core/agents.js";
import { requirePiPeer } from "../backend.js";
import type { AgentFleet, ConnectedMachine } from "../fleet/index.js";
import { boardMigrationWarning } from "../messages/guidance.js";
import {
	requestContext,
	sessionContextPath,
} from "../remote/shepherdr-context.mjs";
import type { PaneInfo } from "../types.js";
import { discoverBoard } from "./discovery.js";
import { BoardMembership } from "./membership.js";
import {
	binding,
	children,
	hubMembers,
	parseBinding,
	removeHubMember,
	saveBinding,
	saveChild,
	saveHubMember,
} from "./records.js";
import { registerSwarm } from "./swarm.js";
import type { ExternalSwarmBridge } from "./swarm-dashboard.js";

export type AgentBoardState = BoardRuntimeState;
export type HubBoardIdentity = Extract<BoardIdentity, { kind: "hub" }>;

export interface BoardJoinOutcome {
	agentName?: string;
	sessionRef?: string;
	identity?: BoardIdentity;
	warning?: string;
}

const JoinResultSchema = obj(
	{
		hubId: str({ minLength: 1 }),
		boardId: str({ minLength: 1 }),
		sessionRef: str({ minLength: 1 }),
	},
	{ open: true },
);
const checkJoinResult = compile(JoinResultSchema).check;

const EXISTING_SESSION_ARGS =
	/^(?:--(?:session(?:-id)?|continue|resume|no-session|fork)(?:=|$)|-[cr]$)/;

/** Private fleet adapter: spawning and attachment policy never enters the shared engine. */
export class AgentBoard {
	readonly membership: BoardMembership;
	private readonly pi: ExtensionAPI;
	private runtime: BoardRuntime | undefined;
	private activeSwarm: ReturnType<typeof registerSwarm>;
	private externalSwarmBridge: ExternalSwarmBridge | undefined;
	private offBoardInvalidation: (() => void) | undefined;
	private failure: Error | undefined;
	private context: ExtensionContext | undefined;
	private constructor(pi: ExtensionAPI, fleet: AgentFleet) {
		this.pi = pi;
		this.membership = new BoardMembership(
			pi,
			(ctx, request) => this.owner().toOwner(ctx, request),
			() => this.owner().active,
			(ctx) => this.binding(ctx),
		);
		const warned = new Set<string>();
		pi.on("session_start", (_event, ctx) => {
			this.context = ctx;
			const sessionId = ctx.sessionManager.getSessionId();
			if (this.failure) ctx.ui.notify(this.failure.message, "error");
			if (this.runtime || warned.has(sessionId)) return;
			try {
				if (binding(ctx).enabled) {
					warned.add(sessionId);
					ctx.ui.notify(boardMigrationWarning(), "warning");
				}
			} catch (error) {
				ctx.ui.notify(
					`Could not restore saved board settings: ${String(error)}`,
					"error",
				);
			}
		});
		pi.on("session_shutdown", () => {
			this.offBoardInvalidation?.();
			this.offBoardInvalidation = undefined;
			this.context = undefined;
		});
		discoverBoard(
			pi,
			(runtime) => {
				runtime.attach({
					request: requestContext,
					commitDirectory: (own, directory, caller, request) =>
						this.membership.commitDirectory(own, directory, caller, request),
					routeNotice: async (ctx, request, signal) => {
						const next = request.route?.[0] ?? request.sessionId;
						const child = children(ctx).find(
							(entry) => entry.binding.sessionId === next,
						);
						if (!child) return false;
						return requirePiPeer(
							fleet.connected(child.machine).client,
						).requestContext(
							sessionContextPath(child.sessionFile),
							{
								...request,
								...(request.route ? { route: request.route.slice(1) } : {}),
							},
							signal,
						);
					},
					hubMembers: (ctx, identity) =>
						hubMembers(ctx, identity).map((member) => ({
							sessionRef: member.sessionRef,
							hubId: member.hubId,
							boardId: member.boardId,
						})),
					routeHubWake: async (ctx, request, signal) => {
						const member = hubMembers(ctx, {
							hubId: request.hubId,
							boardId: request.boardId,
						}).find((entry) => entry.sessionRef === request.targetRef);
						if (!member) return false;
						if (
							!this.activeSwarm?.canWakeHub(
								{
									thread_id: request.threadId,
									author: request.author,
									direct: true,
								},
								request.targetRef,
							)
						)
							return false;
						return requirePiPeer(
							fleet.connected(member.machine).client,
						).requestContext(
							sessionContextPath(member.sessionFile),
							request,
							signal,
						);
					},
					propagateEnabled: async (ctx, enabled) => {
						let boardId: string | undefined;
						await Promise.all(
							children(ctx).map(async (child) => {
								try {
									await requirePiPeer(
										fleet.connected(child.machine).client,
									).requestContext(
										sessionContextPath(child.sessionFile),
										{
											operation: "board-enabled",
											boardId: (boardId ??= this.binding(ctx).boardId),
											enabled,
										},
										AbortSignal.timeout(750),
									);
								} catch {
									/* Resumed children reconcile before their next user turn. */
								}
							}),
						);
					},
				});
				this.runtime = runtime;
				this.activeSwarm = registerSwarm(
					pi,
					fleet,
					runtime,
					(ctx) => this.state(ctx),
					() => this.externalSwarmBridge,
				);
				this.failure = undefined;
				this.subscribeBoardInvalidation();
			},
			(error) => {
				this.failure = error;
				this.context?.ui.notify(error.message, "error");
			},
		);
	}
	static create(pi: ExtensionAPI, fleet: AgentFleet) {
		return new AgentBoard(pi, fleet);
	}
	private owner() {
		if (this.failure) throw this.failure;
		if (!this.runtime)
			throw new Error(
				"Shared Board unavailable. Ask the user to load Agent Comms and reload.",
			);
		return this.runtime;
	}
	private subscribeBoardInvalidation() {
		this.offBoardInvalidation?.();
		this.offBoardInvalidation = undefined;
		const bridge = this.externalSwarmBridge;
		if (!bridge?.onBoardInvalidation || !this.runtime) return;
		this.offBoardInvalidation = bridge.onBoardInvalidation(() => {
			this.syncHubNotices();
		});
	}
	private syncHubNotices() {
		const ctx = this.context;
		const runtime = this.runtime;
		if (!ctx || !runtime) return;
		const current = this.state(ctx);
		if (current.identity?.kind !== "hub") return;
		void runtime.syncHubNotices(ctx).catch(() => undefined);
	}
	requireAvailable() {
		this.owner();
	}
	get swarm() {
		return this.activeSwarm;
	}
	setExternalSwarmBridge(bridge: ExternalSwarmBridge | undefined) {
		this.externalSwarmBridge = bridge;
		this.subscribeBoardInvalidation();
	}
	state(ctx: ExtensionContext | undefined): AgentBoardState {
		if (!ctx) return { status: "off" };
		if (this.failure)
			return { status: "unavailable", reason: this.failure.message };
		if (!this.runtime) {
			try {
				if (binding(ctx).enabled)
					return { status: "unavailable", reason: boardMigrationWarning() };
			} catch (error) {
				return { status: "unavailable", reason: String(error) };
			}
			return { status: "off" };
		}
		return this.runtime.state(ctx);
	}
	enabled(ctx: ExtensionContext | undefined) {
		return this.runtime?.enabled(ctx) ?? false;
	}
	serverEnabled(ctx: ExtensionContext) {
		return this.runtime?.mode(ctx) === "server";
	}
	pinHub(ctx: ExtensionContext, hubId: string, boardId: string) {
		this.owner().pinHub(ctx, hubId, boardId);
	}
	serverConfig(
		ctx: ExtensionContext,
	): { url: string; boardId?: string; hubId?: string } | undefined {
		if (!this.serverEnabled(ctx)) return undefined;
		return this.runtime?.serverConfig(ctx);
	}
	/** In-memory Hub connection including optional Bearer token for Pi controller HTTP/SSE calls only. */
	serverConnection(
		ctx: ExtensionContext,
	):
		| { url: string; token?: string; boardId?: string; hubId?: string }
		| undefined {
		if (!this.serverEnabled(ctx)) return undefined;
		return this.runtime?.serverConnection(ctx);
	}
	binding(ctx: ExtensionContext) {
		const own = binding(ctx);
		// Configuration/defaults belong to the loaded owner, not this protocol reader.
		return own.upstream ? own : { ...own, enabled: this.enabled(ctx) };
	}
	refresh(ctx: ExtensionContext) {
		return this.owner().refresh(ctx);
	}
	execute(ctx: ExtensionContext, input: unknown, requestId: string) {
		return this.owner().execute(ctx, input, requestId);
	}
	handle(ctx: ExtensionContext, value: unknown, signal?: AbortSignal) {
		// Only a missing owner can decline a fresh bind/join without mutating state.
		if (
			!this.runtime &&
			!this.failure &&
			value &&
			typeof value === "object" &&
			"operation" in value &&
			(value.operation === "board-bind" || value.operation === "board-join")
		)
			return null;
		return this.owner().handle(ctx, value, signal);
	}
	promptCatchup(ctx: ExtensionContext) {
		return (
			this.runtime?.promptCatchup(ctx) ??
			Promise.resolve({ content: "", accepted() {} })
		);
	}
	async detachTarget(ctx: ExtensionContext): Promise<void> {
		await this.owner().detach(ctx);
	}
	async verifyJoinedResult(
		ctx: ExtensionContext,
		identity: HubBoardIdentity,
		targetSessionId: string,
		response: unknown,
		nonce: string,
		signal?: AbortSignal,
	): Promise<RuntimeBoardJoinResult> {
		if (!targetSessionId)
			throw new Error("Hub board join requires the target Pi session ID");
		if (!checkJoinResult(response))
			throw new Error("Target returned an invalid Hub board join proof");
		const joined = response as RuntimeBoardJoinResult;
		const expectedSessionRef = boardSessionRef(
			identity.boardId,
			"pi",
			targetSessionId,
		);
		if (
			joined.hubId !== identity.hubId ||
			joined.boardId !== identity.boardId ||
			joined.sessionRef !== expectedSessionRef
		)
			throw new Error(
				"Target did not join the expected Hub board for this Pi session",
			);
		await this.owner().verifyJoin(ctx, expectedSessionRef, nonce, signal);
		return joined;
	}
	saveHubMemberRecord(
		ctx: ExtensionContext,
		identity: HubBoardIdentity,
		targetSessionId: string,
		sessionRef: string,
		machine: string,
		sessionFile: string,
	) {
		const current = this.state(ctx);
		if (
			current.status !== "ready" ||
			!isDeepStrictEqual(current.identity, identity)
		)
			throw new Error("Controller board changed during join");
		saveHubMember(this.pi, {
			controllerSessionId: ctx.sessionManager.getSessionId(),
			hubId: identity.hubId,
			boardId: identity.boardId,
			targetSessionId,
			sessionRef,
			machine,
			sessionFile,
		});
		this.externalSwarmBridge?.ensureSynced?.(ctx);
	}
	detachHubMember(
		ctx: ExtensionContext,
		identity: HubBoardIdentity,
		targetSessionId: string,
		machine: string,
		sessionFile: string,
	) {
		const existing = hubMembers(ctx, identity).find(
			(member) =>
				member.targetSessionId === targetSessionId &&
				member.machine === machine &&
				member.sessionFile === sessionFile,
		);
		if (!existing) return;
		removeHubMember(this.pi, existing);
	}
	async join(
		ctx: ExtensionContext,
		runtime: ConnectedMachine,
		sessionFile: string,
		options: {
			mode: "spawn" | "attach" | "resume";
			targetSessionId?: string;
			expectedIdentity?: BoardIdentity;
			expectedNative?: ReturnType<typeof binding>;
			required?: boolean;
			signal?: AbortSignal;
		},
	): Promise<BoardJoinOutcome> {
		const current = this.state(ctx);
		const optional = options.mode !== "attach" && !options.required;
		if (
			options.mode === "resume" &&
			current.identity?.kind === "hub" &&
			!hubMembers(ctx, current.identity).some(
				(member) =>
					member.targetSessionId === options.targetSessionId &&
					member.machine === runtime.machine &&
					member.sessionFile === sessionFile,
			)
		)
			return {
				warning: "Board not shared. No saved Hub membership for this worker.",
			};
		if (current.status === "off") {
			if (options.required || options.expectedIdentity)
				throw new Error("Controller board is off or changed during board join");
			return {};
		}
		if (current.status === "unavailable" && optional)
			return {
				warning:
					"Board not shared. " + (current.reason ?? "Shared Board unavailable"),
			};
		if (current.status === "unavailable")
			throw new Error(current.reason ?? "Shared Board unavailable");
		const { identity } = current;
		if (!identity) throw new Error("Shared Board identity is unavailable");
		if (
			options.expectedIdentity &&
			!isDeepStrictEqual(identity, options.expectedIdentity)
		)
			throw new Error("Controller board changed during board join");
		const controllerSessionId = ctx.sessionManager.getSessionId();
		if (identity.kind === "hub") {
			if (!options.targetSessionId)
				throw new Error("Hub board join requires the target Pi session ID");
			if (!ctx.sessionManager.getSessionFile())
				throw new Error("Hub board join requires a saved controller session");
			try {
				await runtime.prepareSharing();
				const nonce = randomUUID();
				const result = await requirePiPeer(runtime.client).requestContext(
					sessionContextPath(sessionFile),
					{
						operation: "board-join",
						hubId: identity.hubId,
						boardId: identity.boardId,
						nonce,
					},
					options.signal,
				);
				if (result === null)
					return {
						warning:
							"Board not shared. Enable Board in Agent Comms on the target",
					};
				if (ctx.sessionManager.getSessionId() !== controllerSessionId)
					throw new Error("Controller session changed during board join");
				const joined = await this.verifyJoinedResult(
					ctx,
					identity,
					options.targetSessionId,
					result,
					nonce,
					options.signal,
				);
				if (ctx.sessionManager.getSessionId() !== controllerSessionId)
					throw new Error("Controller session changed during board join");
				this.saveHubMemberRecord(
					ctx,
					identity,
					options.targetSessionId,
					joined.sessionRef,
					runtime.machine,
					sessionFile,
				);
				return {
					agentName: joined.sessionRef,
					sessionRef: joined.sessionRef,
					identity,
				};
			} catch (error) {
				if (
					!optional ||
					options.signal?.aborted ||
					ctx.sessionManager.getSessionId() !== controllerSessionId
				)
					throw error;
				return { warning: "Board sharing not verified. " + String(error) };
			}
		}
		if (options.mode === "resume") {
			const child = children(ctx).find(
				(entry) =>
					entry.machine === runtime.machine &&
					entry.sessionFile === sessionFile,
			);
			if (!child) return {};
			const controllerSessionId = ctx.sessionManager.getSessionId();
			const optional = options.required !== true;
			try {
				const sharing = await requirePiPeer(runtime.client).requestContext(
					sessionContextPath(sessionFile),
					{ operation: "peer-sharing" },
					options.signal,
				);
				if (
					!sharing ||
					typeof sharing !== "object" ||
					!("board" in sharing) ||
					!isDeepStrictEqual(sharing.board, identity)
				) {
					return {
						warning:
							"Resumed worker board identity does not match the controller board",
					};
				}
				return { agentName: child.binding.agentName, identity };
			} catch (error) {
				if (
					!optional ||
					options.signal?.aborted ||
					ctx.sessionManager.getSessionId() !== controllerSessionId
				)
					throw error;
				return { warning: "Board sharing not verified. " + String(error) };
			}
		}
		const own = options.expectedNative ?? {
			...this.binding(ctx),
			enabled: true,
		};
		const file = ctx.sessionManager.getSessionFile();
		if (!file)
			throw new Error(
				"Board child binding requires a saved controller session",
			);
		await runtime.prepareSharing();
		const upstream = runtime.local
			? sessionContextPath(file)
			: requirePiPeer(runtime.client).contextRelayPath();
		const prepared = { ...own, upstream };
		const result = await requirePiPeer(runtime.client).requestContext(
			sessionContextPath(sessionFile),
			{ operation: "board-bind", binding: prepared },
			options.signal,
		);
		if (result === null)
			return {
				warning: "Board not shared. Enable Board in Agent Comms on the target",
			};
		const adopted = parseBinding(result);
		if (
			adopted.boardId !== own.boardId ||
			adopted.databasePath !== own.databasePath ||
			adopted.agentName !== `/${adopted.sessionId}` ||
			adopted.parentSessionId !== own.sessionId ||
			adopted.rootSessionId !== own.rootSessionId ||
			adopted.upstream !== upstream ||
			adopted.sessionId === own.sessionId ||
			(options.targetSessionId !== undefined &&
				adopted.sessionId !== options.targetSessionId)
		)
			throw new Error("Spawned agent did not adopt its board binding");
		if (ctx.sessionManager.getSessionId() !== own.sessionId)
			throw new Error("Controller session changed during board binding");
		await this.owner().toOwner(ctx, {
			operation: "board-register",
			caller: own,
			member: adopted,
		});
		saveChild(this.pi, {
			parentSessionId: own.sessionId,
			binding: adopted,
			machine: runtime.machine,
			sessionFile,
		});
		return { agentName: adopted.agentName, identity };
	}
	async prepare(
		ctx: ExtensionContext,
		runtime: ConnectedMachine,
		_name: string,
		args: readonly string[],
		options?: { required?: boolean },
	) {
		if (!this.runtime && !options?.required) return undefined;
		const current = this.state(ctx);
		const unshared = (reason: string) => ({
			accept: async () => ({ warning: "Board not shared. " + reason }),
		});
		if (current.status === "off") {
			if (options?.required)
				throw new Error("Enable shared Board before spawning with a thread");
			return undefined;
		}
		if (current.status === "unavailable" && !options?.required)
			return unshared(current.reason ?? "Shared Board unavailable");
		if (current.status === "unavailable")
			throw new Error(current.reason ?? "Shared Board unavailable");
		const expectedIdentity = current.identity;
		if (!expectedIdentity)
			throw new Error("Shared Board identity is unavailable");
		if (expectedIdentity.kind === "hub") {
			try {
				this.pinHub(ctx, expectedIdentity.hubId, expectedIdentity.boardId);
			} catch (error) {
				if (options?.required) throw error;
				return unshared(String(error));
			}
		}
		if (args.some((arg) => EXISTING_SESSION_ARGS.test(arg)))
			throw new Error(
				"Shared Board needs a fresh saved session. Use send with task for existing agents",
			);
		const file = ctx.sessionManager.getSessionFile();
		if (!file)
			throw new Error(
				"Board child binding requires a saved controller session",
			);
		await runtime.prepareSharing();
		const own =
			expectedIdentity.kind === "native"
				? { ...this.binding(ctx), enabled: true }
				: undefined;
		if (own) {
			// Persist only session identity/routes, never an empty archive or board.
			saveBinding(this.pi, own);
		}
		return {
			accept: async (agent: PaneInfo, signal?: AbortSignal) => {
				const sessionFile = sessionPath(agent);
				if (!sessionFile) throw new Error("Spawned agent has no session path");
				const name = await nativeAgentName(runtime.client, agent, signal);
				const targetSessionId = name.startsWith("/") ? name.slice(1) : name;
				return this.join(ctx, runtime, sessionFile, {
					mode: "spawn",
					targetSessionId,
					expectedIdentity,
					...(options?.required ? { required: true } : {}),
					...(own ? { expectedNative: own } : {}),
					...(signal ? { signal } : {}),
				});
			},
		};
	}
}
