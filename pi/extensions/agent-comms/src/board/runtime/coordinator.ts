import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	recordBoardActivityMarker,
	registerBoardActivityRenderer,
} from "../activity.js";
import {
	type BoardMode,
	type BoardScope,
	resolvePiBoardServer,
	writeBoardModeConfig,
	writeBoardSummaryAutomatic,
} from "../config.js";
import { registerContextBriefing } from "../context-briefing.js";
import { parseBoardRequest } from "../contract.js";
import { preparePolicyMessage } from "../delivery.js";
import {
	binding,
	type BoardHubPin,
	type BoardRuntimeState,
	boardMode,
	clearHubPin,
	clearSessionBoardMode,
	resolveBoardIdentity,
	saveBinding,
	saveBoardMode,
	saveHubPin,
	sessionBoardMode,
} from "../identity.js";
import type { BoardAdapter } from "../integration.js";
import {
	type BoardEnvelope,
	type BoardHubWakeRequest,
	type BoardJoinRequest,
	type BoardJoinResult,
	parseEnvelope,
} from "../protocol.js";
import type { BoardEngine } from "./engine.js";
import { BoardOwner } from "./owner.js";
import { BoardRouting } from "./routing.js";
import type { PiServerBoardClient } from "./server-client.js";

interface HubVerificationState {
	sessionId: string;
	key: string;
	status: "ready" | "unavailable";
	hubId?: string;
	boardId?: string;
	sessionRef?: string;
	reason?: string;
}

function hubKey(url: string, hubPin?: BoardHubPin): string {
	return JSON.stringify([url, hubPin?.hubId ?? "", hubPin?.boardId ?? ""]);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class BoardRuntime {
	private readonly pi: ExtensionAPI;
	private readonly routing: BoardRouting;
	private readonly owner: BoardOwner;
	private engine: BoardEngine | undefined;
	private engineReady: Promise<BoardEngine> | undefined;
	private briefingRegistered = false;
	private serverClient: PiServerBoardClient | undefined;
	private serverClientReady: Promise<PiServerBoardClient> | undefined;
	private refreshTools: (() => void) | undefined;
	private lastSetting: { sessionId: string; enabled: boolean } | undefined;
	private configError: string | undefined;
	private availabilityWarning: string | undefined;
	private hubState: HubVerificationState | undefined;
	private hubSyncInFlight: Promise<void> | undefined;
	private hubSyncDirty = false;
	constructor(pi: ExtensionAPI) {
		this.pi = pi;
		registerBoardActivityRenderer(pi);
		const availability = (ctx: ExtensionContext, error?: unknown) =>
			this.reportAvailability(ctx, error);
		this.owner = new BoardOwner(
			() => this.requireEngine().turns,
			() => this.requireEngine().summarizer,
			() => this.routing.requireAdapter(),
			(ctx, request, signal) => this.handle(ctx, request, signal),
		);
		this.routing = new BoardRouting(
			pi,
			{
				deliver: (ctx, request) =>
					this.engine?.turns.deliver(ctx, request) ?? false,
			},
			this.owner,
			(ctx) => this.refresh(ctx),
			availability,
		);
		pi.on("session_start", async (_event, ctx) => {
			this.engine?.summarizer.resetSession();
			this.availabilityWarning = undefined;
			this.hubState = undefined;
			this.hubSyncDirty = false;
			await this.refresh(ctx);
			await this.reverify(ctx, AbortSignal.timeout(3000));
		});
		pi.on("session_shutdown", async () => {
			this.owner.swarm.refresh();
			this.hubState = undefined;
			this.hubSyncDirty = false;
			this.engine?.summarizer.resetSession();
			await this.owner.stopExternal();
		});
		pi.on("before_agent_start", async (_event, ctx) => {
			// Reconcile resumed/offline children before tool/prompt preparation.
			const own = binding(ctx);
			if (own.upstream) {
				try {
					const result = await this.toOwner(ctx, {
						operation: "board-call",
						caller: own,
						params: {},
						requestId: "status",
					});
					availability(ctx);
					if (
						typeof result === "object" &&
						result !== null &&
						"enabled" in result &&
						typeof result.enabled === "boolean" &&
						result.enabled !== own.enabled
					)
						saveBinding(pi, { ...own, enabled: result.enabled });
				} catch (error) {
					if (own.enabled) availability(ctx, error);
				}
			}
			await this.refresh(ctx);
			const catchup = await this.promptCatchup(ctx);
			catchup.accepted();
			if (catchup.content)
				return {
					message: preparePolicyMessage({
						customType: "shepherdr-board-catchup",
						content: catchup.content.trim(),
						display: true,
					}),
				};
		});
	}
	reportAvailability(ctx: ExtensionContext, error?: unknown): void {
		const { binding: own, mode } = resolveBoardIdentity(ctx);
		if (error === undefined || mode === "off") {
			this.availabilityWarning = undefined;
			return;
		}
		const message = error instanceof Error ? error.message : String(error);
		const key = JSON.stringify([
			own.sessionId,
			own.boardId,
			own.upstream,
			mode,
			message,
		]);
		if (this.availabilityWarning === key) return;
		this.availabilityWarning = key;
		ctx.ui.notify(`Board unavailable: ${message}`, "warning");
	}
	setToolRefresh(refresh: () => void) {
		this.refreshTools = refresh;
	}
	async population(ctx: ExtensionContext) {
		const own = binding(ctx);
		if (own.upstream) {
			const status = await this.toOwner(
				ctx,
				{
					operation: "board-call",
					caller: own,
					params: {},
					requestId: "briefing-status",
				},
				ctx.signal,
			);
			if (
				!status ||
				typeof status !== "object" ||
				!("enabled" in status) ||
				typeof status.enabled !== "boolean"
			)
				throw new Error("Board status unavailable");
			if (status.enabled !== own.enabled) {
				saveBinding(this.pi, { ...own, enabled: status.enabled });
				await this.refresh(ctx);
			}
			if (!status.enabled) return;
		}
		return this.execute(ctx, { action: "list", of: "threads" }, "briefing");
	}
	mode(ctx: ExtensionContext | undefined): BoardMode {
		return ctx ? boardMode(ctx) : "off";
	}
	private matchingHubState(
		ctx: ExtensionContext,
		url: string,
		hubPin?: BoardHubPin,
	): HubVerificationState | undefined {
		const sessionId = ctx.sessionManager.getSessionId();
		const key = hubKey(url, hubPin);
		return this.hubState?.sessionId === sessionId && this.hubState.key === key
			? this.hubState
			: undefined;
	}
	private recordHubVerified(
		ctx: ExtensionContext,
		url: string,
		hubPin: BoardHubPin | undefined,
		verified: { hubId?: string; boardId?: string; sessionRef?: string },
	) {
		const sessionId = ctx.sessionManager.getSessionId();
		const key = hubKey(url, hubPin);
		const prev = this.matchingHubState(ctx, url, hubPin);
		const hubId = hubPin?.hubId ?? verified.hubId ?? prev?.hubId;
		const boardId = hubPin?.boardId ?? verified.boardId ?? prev?.boardId;
		const sessionRef = verified.sessionRef ?? prev?.sessionRef;
		this.hubState = {
			sessionId,
			key,
			status: hubId && boardId ? "ready" : "unavailable",
			...(hubId ? { hubId } : {}),
			...(boardId ? { boardId } : {}),
			...(sessionRef ? { sessionRef } : {}),
			...(hubId && boardId ? {} : { reason: "Hub identity not yet verified" }),
		};
		this.refreshSwarm(ctx);
	}
	private recordHubUnavailable(
		ctx: ExtensionContext,
		url: string | undefined,
		hubPin: BoardHubPin | undefined,
		reason: string,
	) {
		if (!url) return;
		this.hubState = {
			...this.matchingHubState(ctx, url, hubPin),
			sessionId: ctx.sessionManager.getSessionId(),
			key: hubKey(url, hubPin),
			status: "unavailable",
			...(hubPin ? { hubId: hubPin.hubId, boardId: hubPin.boardId } : {}),
			reason,
		};
		this.refreshSwarm(ctx);
	}
	private refreshSwarm(ctx: ExtensionContext) {
		const { binding: own, mode, hubPin } = resolveBoardIdentity(ctx);
		if (mode === "server") {
			try {
				const server = resolvePiBoardServer(
					ctx.sessionManager.getCwd(),
					hubPin?.hubId,
				);
				const verified = server
					? this.matchingHubState(ctx, server.url, hubPin)
					: undefined;
				if (verified?.hubId && verified.sessionRef && verified.boardId) {
					this.owner.swarm.refresh(own, {
						hubId: verified.hubId,
						boardId: verified.boardId,
						root: verified.sessionRef,
					});
					return;
				}
			} catch {
				// Leave swarm stopped when Hub resolution fails.
			}
			this.owner.swarm.refresh();
			return;
		}
		this.owner.swarm.refresh(own);
	}
	state(ctx: ExtensionContext): BoardRuntimeState {
		const { binding: own, mode, hubPin, setting } = resolveBoardIdentity(ctx);
		if (setting?.error) return { status: "unavailable", reason: setting.error };
		if (mode === "off") return { status: "off" };
		if (mode === "on")
			return {
				status: "ready",
				identity: {
					kind: "native",
					rootSessionId: own.rootSessionId,
					boardId: own.boardId,
				},
			};
		let server: ReturnType<typeof resolvePiBoardServer>;
		try {
			server = resolvePiBoardServer(ctx.sessionManager.getCwd(), hubPin?.hubId);
		} catch (error) {
			return {
				status: "unavailable",
				...(hubPin
					? {
							identity: {
								kind: "hub",
								hubId: hubPin.hubId,
								boardId: hubPin.boardId,
							},
						}
					: {}),
				reason: errorMessage(error),
			};
		}
		if (!server) {
			return {
				status: "unavailable",
				...(hubPin
					? {
							identity: {
								kind: "hub",
								hubId: hubPin.hubId,
								boardId: hubPin.boardId,
							},
						}
					: {}),
				reason: hubPin
					? `Hub "${hubPin.hubId}" is not configured on this machine`
					: "Comms server is not configured (run `agent-comms setup`)",
			};
		}
		const verified = this.matchingHubState(ctx, server.url, hubPin);
		if (verified?.status === "ready" && verified.hubId && verified.boardId) {
			return {
				status: "ready",
				identity: {
					kind: "hub",
					hubId: verified.hubId,
					boardId: verified.boardId,
				},
			};
		}
		const hubId = hubPin?.hubId ?? verified?.hubId;
		const boardId = hubPin?.boardId ?? verified?.boardId ?? server.boardId;
		return {
			status: "unavailable",
			...(hubId && boardId
				? { identity: { kind: "hub", hubId, boardId } }
				: {}),
			reason: verified?.reason ?? "Hub identity not yet verified",
		};
	}
	serverConnection(
		ctx: ExtensionContext | undefined,
	):
		| { url: string; token?: string; boardId?: string; hubId?: string }
		| undefined {
		if (!ctx) return undefined;
		const { mode, hubPin } = resolveBoardIdentity(ctx);
		if (mode !== "server") return undefined;
		let server: ReturnType<typeof resolvePiBoardServer>;
		try {
			server = resolvePiBoardServer(ctx.sessionManager.getCwd(), hubPin?.hubId);
		} catch {
			return undefined;
		}
		if (!server) return undefined;
		const verified = this.matchingHubState(ctx, server.url, hubPin);
		const boardId = hubPin?.boardId ?? server.boardId ?? verified?.boardId;
		const hubId = this.expectedHubIdFor(server, hubPin, verified);
		return {
			url: server.url,
			...(server.token ? { token: server.token } : {}),
			...(boardId ? { boardId } : {}),
			...(hubId ? { hubId } : {}),
		};
	}
	serverConfig(
		ctx: ExtensionContext | undefined,
	): { url: string; boardId?: string; hubId?: string } | undefined {
		const conn = this.serverConnection(ctx);
		if (!conn) return undefined;
		return {
			url: conn.url,
			...(conn.boardId ? { boardId: conn.boardId } : {}),
			...(conn.hubId ? { hubId: conn.hubId } : {}),
		};
	}
	enabled(ctx: ExtensionContext | undefined) {
		return this.mode(ctx) !== "off";
	}
	private isCurrentHubScope(
		ctx: ExtensionContext,
		expectedSessionId: string,
		expectedPin: BoardHubPin | undefined,
		expectedServerUrl: string,
	): boolean {
		if (ctx.sessionManager.getSessionId() !== expectedSessionId) return false;
		const { mode, hubPin, setting } = resolveBoardIdentity(ctx);
		if (mode !== "server" || setting?.error) return false;
		if (
			hubPin?.hubId !== expectedPin?.hubId ||
			hubPin?.boardId !== expectedPin?.boardId
		)
			return false;
		try {
			const current = resolvePiBoardServer(
				ctx.sessionManager.getCwd(),
				hubPin?.hubId,
			);
			return current?.url === expectedServerUrl;
		} catch {
			return false;
		}
	}
	private expectedHubIdFor(
		server: { hubId?: string },
		hubPin: BoardHubPin | undefined,
		prev: HubVerificationState | undefined,
	): string | undefined {
		return hubPin?.hubId ?? server.hubId ?? prev?.hubId;
	}
	async reverify(
		ctx: ExtensionContext,
		signal?: AbortSignal,
	): Promise<BoardRuntimeState> {
		const { mode, hubPin } = resolveBoardIdentity(ctx);
		if (mode !== "server") return this.state(ctx);
		const sessionId = ctx.sessionManager.getSessionId();
		let serverUrl: string | undefined;
		try {
			const client = await this.ensureServerClient();
			if (ctx.sessionManager.getSessionId() !== sessionId)
				return this.state(ctx);
			const server = await client.resolveServerAsync(ctx, hubPin, signal);
			serverUrl = server.url;
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
				return this.state(ctx);
			const prev = this.matchingHubState(ctx, server.url, hubPin);
			const expectedHubId = this.expectedHubIdFor(server, hubPin, prev);
			const status = await client.verifyStatus(server, expectedHubId, signal);
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
				return this.state(ctx);
			const targetBoard =
				hubPin?.boardId ?? server.boardId ?? status.defaultBoardId;
			if (targetBoard) {
				client.clearCache(sessionId);
				const enrolled = await client.ensureSessionRef(
					server,
					status.hubId,
					targetBoard,
					sessionId,
					signal,
				);
				if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
					return this.state(ctx);
				this.recordHubVerified(ctx, server.url, hubPin, {
					hubId: enrolled.hubId ?? status.hubId,
					boardId: enrolled.boardId ?? targetBoard,
					sessionRef: enrolled.sessionRef,
				});
			} else {
				this.recordHubVerified(ctx, server.url, hubPin, {
					hubId: status.hubId,
				});
			}
			this.reportAvailability(ctx);
		} catch (error) {
			if (
				ctx.sessionManager.getSessionId() === sessionId &&
				(!serverUrl ||
					this.isCurrentHubScope(ctx, sessionId, hubPin, serverUrl))
			) {
				this.recordHubUnavailable(ctx, serverUrl, hubPin, errorMessage(error));
				this.reportAvailability(ctx, error);
			}
		}
		return this.state(ctx);
	}
	pinHub(ctx: ExtensionContext, hubId: string, boardId: string) {
		const current = this.state(ctx);
		if (
			current.status !== "ready" ||
			current.identity?.kind !== "hub" ||
			current.identity.hubId !== hubId ||
			current.identity.boardId !== boardId
		)
			throw new Error("Controller Board changed before sharing");
		const { hubPin } = resolveBoardIdentity(ctx);
		if (hubPin) return;
		const route = resolvePiBoardServer(ctx.sessionManager.getCwd(), hubId);
		if (!route || route.url !== this.serverConfig(ctx)?.url)
			throw new Error(
				"Set hubId on the controller’s matching client.json route before sharing this Board",
			);
		const sessionId = ctx.sessionManager.getSessionId();
		const sessionRef = this.matchingHubState(ctx, route.url)?.sessionRef;
		saveHubPin(this.pi, ctx, hubId, boardId);
		this.recordHubVerified(
			ctx,
			route.url,
			{ sessionId, hubId, boardId },
			{
				hubId,
				boardId,
				...(sessionRef ? { sessionRef } : {}),
			},
		);
	}
	async verifyJoin(
		ctx: ExtensionContext,
		sessionRef: string,
		nonce: string,
		signal?: AbortSignal,
	): Promise<void> {
		const sessionId = ctx.sessionManager.getSessionId();
		const { mode, hubPin } = resolveBoardIdentity(ctx);
		if (mode !== "server")
			throw new Error("Hub join verification requires server Board mode");
		let current = this.state(ctx);
		if (current.status !== "ready" || current.identity?.kind !== "hub") {
			current = await this.reverify(ctx, signal);
		}
		if (current.status !== "ready" || current.identity?.kind !== "hub") {
			throw new Error(current.reason ?? "Hub Board is unavailable");
		}
		const { hubId, boardId } = current.identity;
		const client = await this.ensureServerClient();
		const server = client.resolveServer(ctx, hubPin);
		if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
			throw new Error("Session Hub scope changed during join verification");
		await client.verifyJoin(
			server,
			{
				hubId,
				boardId,
				sessionRef,
				nonce,
			},
			signal,
		);
		if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
			throw new Error("Session Hub scope changed during join verification");
		this.pinHub(ctx, hubId, boardId);
	}
	async detach(ctx: ExtensionContext): Promise<void> {
		if (!ctx.isIdle())
			throw new Error("Detach from the Hub after this session settles");
		const { hubPin } = resolveBoardIdentity(ctx);
		if (!hubPin) return;
		clearHubPin(this.pi, ctx);
		// Prevent detaching from a pinned Hub from silently connecting to an unpinned board.server.
		if (sessionBoardMode(ctx) === "server") {
			clearSessionBoardMode(this.pi, ctx);
		}
		this.hubState = undefined;
		this.hubSyncDirty = false;
		this.serverClient?.clearCache(ctx.sessionManager.getSessionId());
		this.owner.swarm.stop();
		await this.refresh(ctx);
	}
	async syncHubNotices(
		ctx: ExtensionContext,
		signal?: AbortSignal,
	): Promise<void> {
		const { mode, setting } = resolveBoardIdentity(ctx);
		if (mode !== "server" || setting?.error) return;
		this.hubSyncDirty = true;
		if (this.hubSyncInFlight) {
			await this.hubSyncInFlight;
			return;
		}
		const sessionId = ctx.sessionManager.getSessionId();
		const work = (async () => {
			while (this.hubSyncDirty) {
				this.hubSyncDirty = false;
				if (ctx.sessionManager.getSessionId() !== sessionId) return;
				const current = resolveBoardIdentity(ctx);
				if (current.mode !== "server" || current.setting?.error) return;
				await this.runHubNoticeSync(ctx, current.hubPin, signal);
			}
		})().finally(() => {
			if (this.hubSyncInFlight === work) this.hubSyncInFlight = undefined;
		});
		this.hubSyncInFlight = work;
		await work;
	}
	private async runHubNoticeSync(
		ctx: ExtensionContext,
		hubPin: BoardHubPin | undefined,
		signal?: AbortSignal,
	): Promise<void> {
		const sessionId = ctx.sessionManager.getSessionId();
		const engine = await this.ensureEngine();
		const client = await this.ensureServerClient();
		if (ctx.sessionManager.getSessionId() !== sessionId) return;
		let server: ReturnType<typeof client.resolveServer>;
		try {
			server = client.resolveServer(ctx, hubPin);
		} catch (error) {
			this.reportAvailability(ctx, error);
			return;
		}
		if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)) return;
		const prev = this.matchingHubState(ctx, server.url, hubPin);
		const expectedHubId = this.expectedHubIdFor(server, hubPin, prev);
		const expectedBoardId = hubPin?.boardId ?? server.boardId ?? prev?.boardId;
		try {
			const page = await client.readDirectPending(
				server,
				{
					...(expectedHubId ? { hubId: expectedHubId } : {}),
					...(expectedBoardId ? { boardId: expectedBoardId } : {}),
					sessionId,
				},
				signal,
			);
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)) return;
			const verifiedHubId = page.hubId ?? expectedHubId;
			const verifiedBoardId = page.boardId ?? expectedBoardId;
			this.recordHubVerified(ctx, server.url, hubPin, {
				...(verifiedHubId ? { hubId: verifiedHubId } : {}),
				...(verifiedBoardId ? { boardId: verifiedBoardId } : {}),
				sessionRef: page.sessionRef,
			});
			this.reportAvailability(ctx);
			const ackIds: string[] = [];
			for (const entry of page.results) {
				if (entry.direct !== true) continue;
				const canWake = this.owner.swarm.canWakeHub(entry, page.sessionRef);
				if (engine.turns.deliverHubDirect(ctx, entry, canWake)) {
					ackIds.push(entry.message_id);
				}
			}
			if (ackIds.length) {
				if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)) return;
				await client.acknowledge(
					server,
					{
						...(verifiedHubId ? { hubId: verifiedHubId } : {}),
						...(verifiedBoardId ? { boardId: verifiedBoardId } : {}),
						sessionId,
						ids: ackIds,
					},
					signal,
				);
			}
			if (
				!this.owner.swarm.thread ||
				!verifiedHubId ||
				!verifiedBoardId ||
				!this.routing.adapter?.hubMembers ||
				!this.routing.adapter.routeHubWake
			)
				return;
			await this.dispatchHubMemberWakes(
				ctx,
				sessionId,
				hubPin,
				server,
				client,
				{
					hubId: verifiedHubId,
					boardId: verifiedBoardId,
					controllerRef: page.sessionRef,
				},
				signal,
			);
		} catch (error) {
			if (this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)) {
				this.recordHubUnavailable(ctx, server.url, hubPin, errorMessage(error));
				this.reportAvailability(ctx, error);
			}
		}
	}
	private async dispatchHubMemberWakes(
		ctx: ExtensionContext,
		sessionId: string,
		hubPin: BoardHubPin | undefined,
		server: ReturnType<PiServerBoardClient["resolveServer"]>,
		client: PiServerBoardClient,
		identity: { hubId: string; boardId: string; controllerRef: string },
		signal?: AbortSignal,
	): Promise<void> {
		const adapter = this.routing.adapter;
		if (!adapter?.hubMembers || !adapter.routeHubWake) return;
		const targets = adapter
			.hubMembers(ctx, { hubId: identity.hubId, boardId: identity.boardId })
			.filter(
				(member) =>
					member.hubId === identity.hubId &&
					member.boardId === identity.boardId &&
					member.sessionRef !== identity.controllerRef,
			);
		for (let start = 0; start < targets.length; start += 16) {
			if (
				signal?.aborted ||
				!this.owner.swarm.thread ||
				!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)
			)
				return;
			await Promise.all(
				targets.slice(start, start + 16).map(async (member) => {
					try {
						const memberPage = await client.readDirectPending(
							server,
							{
								hubId: identity.hubId,
								boardId: identity.boardId,
								sessionRef: member.sessionRef,
							},
							signal,
						);
						if (
							!this.owner.swarm.thread ||
							!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)
						)
							return;
						const stillMember = adapter
							.hubMembers?.(ctx, {
								hubId: identity.hubId,
								boardId: identity.boardId,
							})
							.some(
								(entry) =>
									entry.hubId === identity.hubId &&
									entry.boardId === identity.boardId &&
									entry.sessionRef === member.sessionRef,
							);
						if (!stillMember) return;
						for (const entry of memberPage.results) {
							if (entry.direct !== true || !entry.author) continue;
							if (
								!this.owner.swarm.eligibility(
									entry.thread_id,
									entry.author,
									member.sessionRef,
								)
							)
								continue;
							if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
								return;
							const routeSignal = signal
								? AbortSignal.any([signal, AbortSignal.timeout(2_000)])
								: AbortSignal.timeout(2_000);
							await adapter.routeHubWake?.(
								ctx,
								{
									operation: "board-hub-wake",
									hubId: identity.hubId,
									boardId: identity.boardId,
									targetRef: member.sessionRef,
									threadId: entry.thread_id,
									messageId: entry.message_id,
									author: entry.author,
								},
								routeSignal,
							);
						}
					} catch {
						// Best-effort hint: unaccepted direct posts remain pending for retry.
					}
				}),
			);
		}
	}
	async promptCatchup(ctx: ExtensionContext) {
		const { mode, hubPin } = resolveBoardIdentity(ctx);
		if (mode === "off") return { content: "", accepted() {} };
		if (mode === "server") {
			const sessionId = ctx.sessionManager.getSessionId();
			await this.ensureEngine();
			const client = await this.ensureServerClient();
			let server: ReturnType<typeof client.resolveServer> | undefined;
			try {
				server = client.resolveServer(ctx, hubPin);
			} catch {
				// Caught inside catchup.
			}
			const serverUrl = server?.url;
			const prev = serverUrl
				? this.matchingHubState(ctx, serverUrl, hubPin)
				: undefined;
			const expectedHubId = server
				? this.expectedHubIdFor(server, hubPin, prev)
				: hubPin?.hubId;
			return client.catchup(
				this.pi,
				ctx,
				{
					...(hubPin ? { hubPin } : {}),
					...(expectedHubId ? { expectedHubId } : {}),
					onVerified: (verified) => {
						if (
							serverUrl &&
							this.isCurrentHubScope(ctx, sessionId, hubPin, serverUrl)
						)
							this.recordHubVerified(ctx, serverUrl, hubPin, verified);
					},
				},
				(c, e) => {
					if (
						e !== undefined &&
						(!serverUrl ||
							this.isCurrentHubScope(c, sessionId, hubPin, serverUrl))
					)
						this.recordHubUnavailable(c, serverUrl, hubPin, errorMessage(e));
					this.reportAvailability(c, e);
				},
			);
		}
		return (await this.ensureEngine()).catchup.read(ctx);
	}
	async refresh(ctx: ExtensionContext) {
		const { binding: own, mode, setting } = resolveBoardIdentity(ctx);
		const activeMode = mode !== "off";
		this.refreshSwarm(ctx);
		if (activeMode) await this.ensureEngine();
		// Native Pi also needs projection of saved briefings while Board is off.
		if (
			!this.briefingRegistered &&
			(activeMode ||
				ctx.sessionManager
					.getEntries()
					.some(
						(entry) =>
							entry.type === "custom" &&
							entry.customType === "codex-context-briefing",
					))
		)
			this.ensureBriefing();
		this.engine?.awareness.refresh(ctx);
		if (setting?.error && setting.error !== this.configError)
			ctx.ui.notify(`Board disabled: ${setting.error}`, "error");
		this.configError = setting?.error;
		const active = this.pi.getActiveTools().filter((name) => name !== "board");
		if (activeMode) active.push("board");
		this.pi.setActiveTools(active);
		this.refreshTools?.();
		if (mode !== "on") {
			this.engine?.turns.active.clear();
			this.engine?.summarizer.cancelAll();
		}
		await this.owner.refreshExternal(ctx);
		const changed =
			this.lastSetting?.sessionId !== own.sessionId ||
			this.lastSetting.enabled !== own.enabled;
		this.lastSetting = { sessionId: own.sessionId, enabled: own.enabled };
		if (changed && !own.upstream)
			await this.routing.propagateEnabled(ctx, own.enabled);
	}
	async setMode(ctx: ExtensionContext, scope: BoardScope, mode: BoardMode) {
		if (!ctx.isIdle())
			throw new Error("Change the board setting after this session settles");
		const own = binding(ctx);
		if (own.upstream)
			throw new Error("Change the board setting in the owning root session");
		if (scope === "session") {
			if (mode === "on" && resolveBoardIdentity(ctx).hubPin)
				clearHubPin(this.pi, ctx);
			saveBoardMode(this.pi, ctx, mode);
		} else {
			writeBoardModeConfig(own.ownerFolder, scope, mode);
		}
		if (resolveBoardIdentity(ctx).mode !== "server") this.hubState = undefined;
		await this.refresh(ctx);
		if (mode === "server") await this.reverify(ctx);
	}
	async setSetting(ctx: ExtensionContext, scope: BoardScope, enabled: boolean) {
		await this.setMode(ctx, scope, enabled ? "on" : "off");
	}
	status(ctx: ExtensionContext, includeArchive = true) {
		const { binding: own, mode, hubPin, setting } = resolveBoardIdentity(ctx);
		const source = hubPin
			? "session pin"
			: (setting?.source ?? "inherited from owner");
		if (mode === "server") {
			let server: ReturnType<typeof resolvePiBoardServer>;
			let resolveError: string | undefined;
			try {
				server = resolvePiBoardServer(own.ownerFolder, hubPin?.hubId);
			} catch (error) {
				resolveError = errorMessage(error);
			}
			const st = this.state(ctx);
			const hubId =
				hubPin?.hubId ??
				(st.identity?.kind === "hub" ? st.identity.hubId : undefined);
			const boardId =
				hubPin?.boardId ??
				(st.identity?.kind === "hub" ? st.identity.boardId : server?.boardId);
			const target = server
				? `${server.url}${hubId ? ` · hub ${hubId}` : ""}${boardId ? ` · ${boardId}` : ""}`
				: hubPin
					? `hub ${hubPin.hubId} unconfigured on this machine`
					: "unconfigured (run `agent-comms setup`)";
			const detail =
				resolveError ??
				setting?.error ??
				(st.status === "unavailable" && st.reason ? st.reason : undefined);
			return `Board server (${source}, ${st.status}): ${target}${detail ? `\n${detail}` : ""}`;
		}
		if (mode === "off")
			return `Board off (${source})${includeArchive ? `. ${own.boardId}\nArchive: ${own.databasePath}` : ""}${setting?.error ? `\n${setting.error}` : ""}`;
		return `Board on (${source})${includeArchive ? `. ${own.boardId}\nArchive: ${own.databasePath}` : ""}${setting?.error ? `\n${setting.error}` : ""}`;
	}
	setAutomaticSummaries(ctx: ExtensionContext, automatic: boolean) {
		writeBoardSummaryAutomatic(ctx.cwd, automatic);
		if (!automatic) this.engine?.summarizer.cancelAll();
	}
	async execute(ctx: ExtensionContext, input: unknown, requestId: string) {
		const params = parseBoardRequest(input);
		const {
			binding: caller,
			mode,
			hubPin,
			setting,
		} = resolveBoardIdentity(ctx);
		if (setting?.error) throw new Error(setting.error);
		if (mode === "off")
			throw new Error(
				"Board is off; the user can enable it with /board on or /board server",
			);
		let value: unknown;
		if (mode === "server") {
			const sessionId = ctx.sessionManager.getSessionId();
			const client = await this.ensureServerClient();
			const server = client.resolveServer(ctx, hubPin);
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
				throw new Error("Session Hub scope changed before executing request");
			const prev = this.matchingHubState(ctx, server.url, hubPin);
			const expectedHubId = this.expectedHubIdFor(server, hubPin, prev);
			value = await client.execute(
				ctx,
				params,
				requestId,
				{
					...(hubPin ? { hubPin } : {}),
					...(expectedHubId ? { expectedHubId } : {}),
					onVerified: (verified) => {
						if (this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
							this.recordHubVerified(ctx, server.url, hubPin, verified);
					},
				},
				ctx.signal,
			);
			if (
				params.action !== undefined &&
				(params.action === "post" ||
					params.action === "reply" ||
					params.action === "status") &&
				value &&
				typeof value === "object" &&
				this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)
			) {
				const record = value as Record<string, unknown>;
				const messageId =
					typeof record["message_id"] === "string"
						? record["message_id"]
						: undefined;
				const threadId =
					typeof record["thread_id"] === "string"
						? record["thread_id"]
						: params.thread;
				const author =
					typeof record["author"] === "string"
						? record["author"]
						: (this.matchingHubState(ctx, server.url, hubPin)?.sessionRef ??
							caller.agentName);
				if (messageId && threadId) {
					const text = params.text ?? "";
					this.owner.swarm.committed(
						{
							message_id: messageId,
							channel_name:
								typeof record["channel_name"] === "string"
									? record["channel_name"]
									: (params.channel ?? ""),
							author,
							thread_id: threadId,
							created_at:
								typeof record["created_at"] === "string"
									? record["created_at"]
									: new Date().toISOString().slice(0, 16) + "Z",
							text_preview: text.slice(0, 300),
							n_chars: text.length,
							truncated: text.length > 300,
						},
						params,
					);
				}
			}
		} else {
			value = await this.toOwner(
				ctx,
				{
					operation: "board-call",
					caller,
					params,
					requestId,
				},
				ctx.signal,
			);
		}
		if (params.action === undefined) return value;
		if (params.action === "read") this.engine?.awareness.markRead(ctx, value);
		try {
			recordBoardActivityMarker(this.pi, ctx, params, value, requestId);
		} catch {
			// Presentation failure must not turn a successful operation into a retry.
			ctx.ui.notify(
				"Board action succeeded. Its history notice is unavailable. Do not repeat writes just to restore the notice.",
				"warning",
			);
		}
		return value;
	}
	private async joinBoard(
		ctx: ExtensionContext,
		request: BoardJoinRequest,
		signal?: AbortSignal,
	): Promise<BoardJoinResult> {
		if (!ctx.isIdle())
			throw new Error("Join a Hub board only while the session is idle");
		const sessionId = ctx.sessionManager.getSessionId();
		const identity = resolveBoardIdentity(ctx);
		if (identity.binding.upstream)
			throw new Error("Session is already bound to a native parent board");
		if (identity.mode === "off" || identity.setting?.error)
			throw new Error(
				"Board is turned off for this session; enable it before joining a Hub",
			);
		const samePin =
			identity.hubPin?.hubId === request.hubId &&
			identity.hubPin.boardId === request.boardId;
		if (identity.hubPin && !samePin)
			throw new Error(
				`Session is already pinned to Hub ${identity.hubPin.hubId} board ${identity.hubPin.boardId}; detach first`,
			);
		if (
			!samePin &&
			ctx.sessionManager
				.getEntries()
				.some(
					(entry) =>
						entry.type === "message" &&
						["user", "assistant"].includes(entry.message.role),
				)
		)
			throw new Error(
				"Join a Hub board only in a fresh idle session before its first task",
			);
		const client = await this.ensureServerClient();
		const joined = await client.join(
			ctx,
			{
				hubId: request.hubId,
				boardId: request.boardId,
				nonce: request.nonce,
			},
			signal,
		);
		if (ctx.sessionManager.getSessionId() !== sessionId)
			throw new Error("Session changed during Hub join");
		const after = resolveBoardIdentity(ctx);
		if (
			after.binding.upstream ||
			after.mode === "off" ||
			after.setting?.error ||
			(after.hubPin &&
				(after.hubPin.hubId !== joined.hubId ||
					after.hubPin.boardId !== joined.boardId))
		)
			throw new Error("Session Board state changed during Hub join");
		if (!samePin && !after.hubPin) {
			saveHubPin(this.pi, ctx, joined.hubId, joined.boardId);
		}
		this.recordHubVerified(
			ctx,
			joined.server.url,
			{
				sessionId,
				hubId: joined.hubId,
				boardId: joined.boardId,
			},
			{
				hubId: joined.hubId,
				boardId: joined.boardId,
				sessionRef: joined.sessionRef,
			},
		);
		await this.refresh(ctx);
		return {
			hubId: joined.hubId,
			boardId: joined.boardId,
			sessionRef: joined.sessionRef,
		};
	}
	private async handleBoardHubWake(
		ctx: ExtensionContext,
		request: BoardHubWakeRequest,
		signal?: AbortSignal,
	): Promise<boolean> {
		const sessionId = ctx.sessionManager.getSessionId();
		const identity = resolveBoardIdentity(ctx);
		if (identity.mode !== "server" || identity.setting?.error) return false;
		const hubPin = identity.hubPin;
		if (
			!hubPin ||
			hubPin.hubId !== request.hubId ||
			hubPin.boardId !== request.boardId
		)
			return false;
		const engine = await this.ensureEngine();
		const client = await this.ensureServerClient();
		let server: ReturnType<typeof client.resolveServer>;
		try {
			server = client.resolveServer(ctx, hubPin);
		} catch (error) {
			this.reportAvailability(ctx, error);
			return false;
		}
		if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
			return false;
		try {
			const page = await client.readDirectPending(
				server,
				{
					hubId: hubPin.hubId,
					boardId: hubPin.boardId,
					sessionId,
				},
				signal,
			);
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
				return false;
			if (
				page.hubId !== request.hubId ||
				page.boardId !== request.boardId ||
				page.sessionRef !== request.targetRef
			)
				return false;
			this.recordHubVerified(ctx, server.url, hubPin, {
				hubId: page.hubId,
				boardId: page.boardId,
				sessionRef: page.sessionRef,
			});
			this.reportAvailability(ctx);
			const match = page.results.find(
				(entry) =>
					entry.message_id === request.messageId &&
					entry.thread_id === request.threadId &&
					entry.direct === true &&
					entry.author === request.author,
			);
			if (!match) return false;
			// Worker independently verified exact pin, target, message, author, and direct flag.
			if (!engine.turns.deliverHubDirect(ctx, match, true)) return false;
			if (!this.isCurrentHubScope(ctx, sessionId, hubPin, server.url))
				return true;
			await client.acknowledge(
				server,
				{
					hubId: hubPin.hubId,
					boardId: hubPin.boardId,
					sessionId,
					ids: [match.message_id],
				},
				signal,
			);
			return true;
		} catch (error) {
			if (this.isCurrentHubScope(ctx, sessionId, hubPin, server.url)) {
				this.recordHubUnavailable(ctx, server.url, hubPin, errorMessage(error));
				this.reportAvailability(ctx, error);
			}
			return false;
		}
	}
	async handle(ctx: ExtensionContext, value: unknown, signal?: AbortSignal) {
		const envelope = parseEnvelope(value);
		if (envelope.operation === "board-join") {
			return this.joinBoard(ctx, envelope, signal);
		}
		if (envelope.operation === "board-hub-wake") {
			return this.handleBoardHubWake(ctx, envelope, signal);
		}
		if (this.enabled(ctx)) await this.ensureEngine();
		return this.routing.handle(ctx, envelope, signal);
	}
	async toOwner(
		ctx: ExtensionContext,
		request: BoardEnvelope,
		signal?: AbortSignal,
	) {
		if (this.enabled(ctx)) await this.ensureEngine();
		return this.routing.toOwner(ctx, request, signal);
	}
	private ensureServerClient() {
		if (this.serverClient) return Promise.resolve(this.serverClient);
		return (this.serverClientReady ??= import("./server-client.js").then(
			({ PiServerBoardClient }) =>
				(this.serverClient = new PiServerBoardClient()),
		));
	}
	private ensureEngine() {
		return (this.engineReady ??= Promise.resolve().then(async () => {
			const { createBoardEngine } = await import("./engine.js");
			const engine = await createBoardEngine(this.pi, this);
			this.engine = engine;
			return engine;
		}));
	}
	private ensureBriefing() {
		if (this.briefingRegistered) return;
		registerContextBriefing(this.pi, async (ctx, windowId) => {
			if (!this.enabled(ctx)) return;
			return (await this.ensureEngine()).awareness.record(ctx, windowId);
		});
		this.briefingRegistered = true;
	}
	private requireEngine() {
		if (!this.engine) throw new Error("Board is not ready");
		return this.engine;
	}
	get swarm(): Pick<
		BoardOwner["swarm"],
		| "start"
		| "join"
		| "stop"
		| "thread"
		| "subscribe"
		| "eligibility"
		| "canWakeHub"
	> {
		return this.owner.swarm;
	}
	get adapter() {
		return this.routing.adapter;
	}
	attach(adapter: BoardAdapter) {
		this.routing.attach(adapter);
	}
	get active() {
		return (
			this.engine?.turns.active ??
			new Map<string, { sessionId: string; turnId: string }>()
		);
	}
}
