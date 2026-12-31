import { watch } from "node:fs";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	type BackendConnection,
	isPositiveSafeInt,
	type PiPeerTransport,
	type ProcessIdentity,
	type ProcessProbe,
	type TerminalInput,
} from "../backend.js";
import { CoreAdmission } from "../core/admission.js";
import type { CoreMachine } from "../core/machines.js";
import { piExecutable } from "../core/pi-executable.mjs";
import type { TerminalPeer } from "../core/terminal-peer.mjs";
import {
	rollbackCreatedLocation,
	type StartAgentParams,
	type StartedAgent,
	UnstartedAgentLaunchError,
} from "../launch-contract.js";
import {
	findSavedNotesSessions,
	readSavedNotesSession,
} from "../remote/notes-reader.mjs";
import { openPeerChannel } from "../remote/shepherdr-channel.mjs";
import { requestContext } from "../remote/shepherdr-context.mjs";
import {
	sendPeerCommands,
	sendPeerExtensionReply,
	sendPeerFocus,
	sendPeerMessage,
} from "../remote/shepherdr-peer.mjs";
import { readSessionHeader } from "../remote/shepherdr-session.mjs";
import type {
	AgentStatus,
	PaneInfo,
	PeerChannel,
	SessionSnapshot,
} from "../types.js";
import {
	publishRexExternalBinding,
	readAllRexExternalBindings,
	readAllRexBlockBindings,
	readRexExternalBinding,
	readRexBlockBinding,
	removeRexExternalBinding,
	type RexBlockBinding,
	type RexExternalBinding,
	rexBlockBindingDir,
	rexBlockBindingPath,
} from "./binding.js";
import {
	type RexBlockSummary,
	type RexEventEnvelope,
	type RexEventStream,
	type RexProgramStatusRecord,
	type RexSessionView,
	rexApiCall,
	rexBlockCall,
	rexCapture,
	rexCloseBlock,
	RexError,
	rexResolveBlockSession,
	rexServerStatus,
	rexSessionList,
	rexSessionListBlocks,
	rexSessionView,
	spawnRexEvents,
} from "./cli.js";
import { rexBlockId } from "./env.js";
import {
	discoverRexMachines,
	isProvisionalRexCatalogId,
	type KnownRexCatalogHost,
} from "./hosts.js";
import type { ExternalHarnessKind, ResolvedHarness } from "../harness.js";

const REX_SHELL_FLAVOR = "com.superlogical.terminal.shell";
const RELEVANT_BLOCK_EVENTS = new Set([
	"child_exited",
	"program_status_changed",
	"program_status_removed",
	"pwd_changed",
	"title_changed",
]);
const IGNORED_SESSION_EVENTS = new Set([
	"client_connected",
	"client_disconnected",
	"client_connection_changed",
	"active_window_changed",
	"keymap_changed",
	"tailscale_status_changed",
]);

function mapProgramStatus(records: RexProgramStatusRecord[]): AgentStatus {
	const piRecord = records.find(
		(record) => record.app === "pi" || record.effective_app === "pi",
	);
	const record = piRecord ?? records[0];
	if (!record) return "unknown";
	const state = record.state;
	if (state === "error") return "done";
	if (
		state === "idle" ||
		state === "working" ||
		state === "blocked" ||
		state === "done"
	)
		return state;
	return "unknown";
}

function parsePwd(value: unknown): string | undefined {
	if (typeof value !== "string" || !value) return undefined;
	if (value.startsWith("file://")) {
		try {
			return fileURLToPath(value);
		} catch {
			return undefined;
		}
	}
	return value;
}

function isRexBlockId(value: string): boolean {
	return value.startsWith("block:") && value.length > "block:".length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRexNotFound(error: unknown): boolean {
	return (
		error instanceof RexError &&
		(error.kind === "not_found" || error.kind === "session_not_found")
	);
}

async function resolveRexSessionForProbe(
	target: string,
	signal?: AbortSignal,
	server?: string,
): Promise<
	| { status: "resolved"; sessionId: string }
	| { status: "exited" }
	| { status: "unknown"; error?: unknown }
> {
	let result: Record<string, unknown>;
	try {
		result = await rexApiCall(
			"target.resolve",
			{ kinds: ["session"], queries: [target] },
			{
				timeoutMs: 5_000,
				...(server ? { server } : {}),
				...(signal ? { signal } : {}),
			},
		);
	} catch (error) {
		if (signal?.aborted) throw signal.reason;
		return { status: "unknown", error };
	}
	const results = result["results"];
	if (!Array.isArray(results) || results.length !== 1)
		return { status: "unknown" };
	const first = results[0];
	if (!isPlainObject(first)) return { status: "unknown" };
	if (first["status"] === "not_found") return { status: "exited" };
	if (first["status"] !== "resolved") return { status: "unknown" };
	const resolved = first["target"];
	if (!isPlainObject(resolved)) return { status: "unknown" };
	const sessionId = resolved["session_id"];
	if (typeof sessionId !== "string" || !sessionId) return { status: "unknown" };
	return { status: "resolved", sessionId };
}

function interpretRexProcess(
	processInfo: Record<string, unknown>,
): ProcessProbe {
	if (!("child" in processInfo) && !("last_exit" in processInfo))
		return { status: "unknown" };
	const child = processInfo["child"];
	const hasExit = processInfo["last_exit"] != null;
	if (child === null || child === undefined)
		return { status: hasExit ? "exited" : "unknown" };
	if (!isPlainObject(child) || hasExit) return { status: "unknown" };
	const pid = child["pid"];
	if (!isPositiveSafeInt(pid)) return { status: "unknown" };
	return { status: "live", identity: { pid } };
}

function extractBlockIds(result: Record<string, unknown>): string[] {
	const ids = result["block_ids"];
	if (!Array.isArray(ids)) return [];
	return ids.filter((id): id is string => typeof id === "string" && !!id);
}

function readStatusRecords(
	result: Record<string, unknown>,
): RexProgramStatusRecord[] {
	const raw = result["records"];
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry) => {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
		const record = entry as Record<string, unknown>;
		if (typeof record["state"] !== "string") return [];
		return [
			{
				state: record["state"],
				...(typeof record["id"] === "string" ? { id: record["id"] } : {}),
				...(typeof record["app"] === "string" ? { app: record["app"] } : {}),
				...(typeof record["effective_app"] === "string"
					? { effective_app: record["effective_app"] }
					: {}),
				...(typeof record["title"] === "string"
					? { title: record["title"] }
					: {}),
				...(typeof record["msg"] === "string" ? { msg: record["msg"] } : {}),
				...(typeof record["updated_at"] === "string"
					? { updated_at: record["updated_at"] }
					: {}),
			},
		];
	});
}

function findBlockInView(
	view: RexSessionView,
	blockId: string,
): { block: RexBlockSummary; windowId?: string } | undefined {
	for (const win of view.windows ?? []) {
		for (const layer of win.layers) {
			const found = layer.blocks.find((block) => block.block_id === blockId);
			if (found)
				return {
					block: { ...found, window_id: win.window_id },
					windowId: win.window_id,
				};
		}
	}
	return undefined;
}

// Pi reloads extension modules, but worker ownership lasts until the process quits.
const ownershipKey = Symbol.for("pi-shepherdr.rex.parentLifetimeBlocks");
const ownershipEntriesKey = Symbol.for("pi-shepherdr.rex.parentLifetimeOwned");
const placementKey = Symbol.for("pi-shepherdr.rex.placement");
interface OwnedRexBlock {
	blockId: string;
	remote?: CoreMachine;
	expectedHostId?: string;
}
const owner = process as NodeJS.Process & {
	[ownershipKey]?: Set<string>;
	[ownershipEntriesKey]?: Map<string, OwnedRexBlock>;
	[placementKey]?: Promise<void>;
};
const owned = (owner[ownershipKey] ??= new Set<string>());
const ownedEntries = (owner[ownershipEntriesKey] ??= new Map<
	string,
	OwnedRexBlock
>());

function ownedBlockKey(blockId: string, remoteId?: string): string {
	return `${remoteId ?? ""}\0${blockId}`;
}

function trackOwnedBlock(
	blockId: string,
	remote?: CoreMachine,
	expectedHostId?: string,
): void {
	const key = ownedBlockKey(
		blockId,
		remote ? (expectedHostId ?? remote.id) : undefined,
	);
	ownedEntries.set(key, {
		blockId,
		...(remote ? { remote } : {}),
		...(remote && expectedHostId ? { expectedHostId } : {}),
	});
	if (!remote) owned.add(blockId);
}

function untrackOwnedBlock(
	blockId: string,
	remote?: CoreMachine,
	expectedHostId?: string,
): void {
	ownedEntries.delete(
		ownedBlockKey(blockId, remote ? (expectedHostId ?? remote.id) : undefined),
	);
	if (remote) ownedEntries.delete(ownedBlockKey(blockId, remote.id));
	if (!remote) owned.delete(blockId);
}

export async function closeParentLifetimeBlocks(): Promise<void> {
	await owner[placementKey];
	const entries: OwnedRexBlock[] = [...ownedEntries.values()];
	for (const legacyId of owned) {
		if (!ownedEntries.has(ownedBlockKey(legacyId)))
			entries.push({ blockId: legacyId });
	}
	await Promise.allSettled(
		entries.map(async ({ blockId, remote, expectedHostId }) => {
			const server = remote?.host;
			if (server && expectedHostId) {
				const status = await rexServerStatus(undefined, server, 5_000);
				if (status.host_id !== expectedHostId) {
					untrackOwnedBlock(blockId, remote, expectedHostId);
					return;
				}
			}
			const sessionId = await rexResolveBlockSession(
				blockId,
				undefined,
				server,
			);
			if (sessionId) await rexCloseBlock(sessionId, blockId, undefined, server);
			untrackOwnedBlock(blockId, remote, expectedHostId);
			if (!server)
				await removeRexExternalBinding(blockId).catch(() => undefined);
		}),
	);
}

function extractCreatedSessionBlock(
	created: Record<string, unknown>,
): { sessionId: string; blockId: string } | undefined {
	const sessionId = created["session_id"];
	if (typeof sessionId !== "string" || !sessionId) return undefined;
	const windows = created["initial_windows"];
	if (!Array.isArray(windows) || windows.length === 0) return undefined;
	const first = windows[0];
	if (!isPlainObject(first)) return undefined;
	const ids = extractBlockIds(first);
	if (ids.length === 0) return undefined;
	return { sessionId, blockId: ids[0]! };
}

export class RexConnection implements BackendConnection {
	readonly kind = "rex" as const;
	readonly displayName = "Rex" as const;
	readonly operatorPrefix = "rex" as const;
	readonly helpCommand = "rex --help" as const;
	readonly requiresSameWorkspaceForFocus = true;
	private readonly lifetime = new AbortController();
	private readonly focusChannels = new Set<PeerChannel>();
	private readonly eventStreams = new Set<RexEventStream>();
	private readonly peer: TerminalPeer = {
		terminal: (address) => this.getPeerTerminal(address),
		closeTerminal: (address) => this.closeTerminal(address),
	};
	private hostId: string | undefined;
	private readonly blockId: string | null;
	private readonly knownCatalogHostIds = new Map<string, KnownRexCatalogHost>();
	private get server(): string | undefined {
		return this.remote?.host;
	}
	private get controllerBlockId(): string {
		if (!this.blockId)
			throw new Error("Rex placement requires a Rex controller");
		return this.blockId;
	}
	readonly remote: CoreMachine | undefined;
	readonly admission: CoreAdmission;
	readonly piPeer: PiPeerTransport | undefined;

	constructor(
		blockId: string | null | undefined = rexBlockId(),
		remote?: CoreMachine,
	) {
		if (remote) {
			this.remote = remote;
			this.blockId = null;
			this.admission = new CoreAdmission("rex", remote.id);
			this.piPeer = undefined;
			return;
		}
		if (blockId === undefined)
			throw new RexError(
				"Rex backend requires REX_BLOCK to be set without HC_TERMINAL_SOCKET.",
				"unavailable",
			);
		this.remote = undefined;
		this.blockId = blockId;
		this.admission = new CoreAdmission("rex", undefined);
		this.piPeer = this.createLocalPiPeer();
	}

	rememberCatalogHostIds(
		catalogIds: readonly string[] | undefined,
		hostId: string,
	): void {
		if (!catalogIds || !hostId) return;
		for (const id of catalogIds) {
			const existing = this.knownCatalogHostIds.get(id);
			this.knownCatalogHostIds.set(id, {
				hostId,
				...(existing?.endpointKey ? { endpointKey: existing.endpointKey } : {}),
			});
		}
	}

	private createLocalPiPeer(): PiPeerTransport {
		return {
			reader: undefined,
			supportsContextRelay: false,
			requestContext: (path, request, signal) =>
				requestContext(path, request, signal),
			readSavedSession: (path, history, signal) =>
				this.admission.run(
					"bulk",
					() => readSavedNotesSession(path, signal, history),
					signal,
				),
			sessionHeader: async (path, signal) => {
				signal?.throwIfAborted();
				return readSessionHeader(path);
			},
			findSavedSessions: (threadId, signal) => {
				signal?.throwIfAborted();
				return this.admission.run(
					"bulk",
					() => findSavedNotesSessions(threadId, signal),
					signal,
				);
			},
			startContextRelay: () =>
				Promise.reject(
					new Error("Local context routes use the controller session"),
				),
			contextRelayPath: () => {
				throw new Error(
					"Shared context relay is unavailable on the local Rex backend.",
				);
			},
			sendMessage: (agent, message) =>
				sendPeerMessage(this.peer, agent, message),
			commands: (agent) => sendPeerCommands(this.peer, agent),
			replyExtension: (agent, reply) =>
				sendPeerExtensionReply(this.peer, agent, reply),
			focus: (agent, request) => sendPeerFocus(this.peer, agent, request),
			openFocusChannel: async (agent, request) => {
				this.lifetime.signal.throwIfAborted();
				const channel = await openPeerChannel(this.peer, agent, request);
				if (this.lifetime.signal.aborted) {
					channel.close();
					this.lifetime.signal.throwIfAborted();
				}
				this.focusChannels.add(channel);
				channel.onClose(() => this.focusChannels.delete(channel));
				return channel;
			},
		};
	}

	close(): void {
		this.lifetime.abort();
		this.admission.close();
		for (const channel of this.focusChannels) channel.close();
		this.focusChannels.clear();
		for (const stream of this.eventStreams) stream.close();
		this.eventStreams.clear();
	}

	private verifyRemoteHostId(status: { host_id: string }): void {
		if (!this.remote) return;
		const expected =
			this.hostId ??
			(!isProvisionalRexCatalogId(this.remote.id) ? this.remote.id : undefined);
		if (expected && status.host_id !== expected) {
			throw new RexError(
				`Rex host ${JSON.stringify(this.remote.name)} reported host_id ${status.host_id} instead of expected ${expected}.`,
				"unavailable",
			);
		}
	}

	async coreIdentity(): Promise<{ id: string; name: string }> {
		const status = await rexServerStatus(this.lifetime.signal, this.server);
		if (this.remote) {
			this.verifyRemoteHostId(status);
			this.hostId = status.host_id;
			return { id: status.host_id, name: this.remote.name };
		}
		if (this.blockId === null) {
			this.hostId = status.host_id;
			return { id: status.host_id, name: hostname() };
		}
		const sessionId = await rexResolveBlockSession(
			this.controllerBlockId,
			this.lifetime.signal,
			this.server,
		);
		if (!sessionId) {
			throw new RexError(
				`Shepherdr could not activate on Rex: REX_BLOCK (${this.controllerBlockId}) is not a live block on the local Rex server.`,
				"unavailable",
			);
		}
		const blocks = await rexSessionListBlocks(
			sessionId,
			this.lifetime.signal,
			this.server,
		);
		const self = blocks.find(
			(block) => block.block_id === this.controllerBlockId,
		);
		if (!self) {
			throw new RexError(
				`Shepherdr could not activate on Rex: REX_BLOCK (${this.controllerBlockId}) is not a live block in session ${sessionId}.`,
				"unavailable",
			);
		}
		if (self.host_id && self.host_id !== status.host_id) {
			throw new RexError(
				`Shepherdr could not activate on Rex: REX_BLOCK (${this.controllerBlockId}) does not belong to the local Rex host.`,
				"unavailable",
			);
		}
		this.hostId = status.host_id;
		return { id: status.host_id, name: hostname() };
	}

	private async ensureHostId(signal?: AbortSignal): Promise<string> {
		if (this.hostId) return this.hostId;
		const status = await rexServerStatus(signal, this.server);
		this.verifyRemoteHostId(status);
		this.hostId = status.host_id;
		return this.hostId;
	}

	async machines(): Promise<CoreMachine[]> {
		if (this.remote) return [];
		const hostId = await this.ensureHostId(this.lifetime.signal);
		return discoverRexMachines(
			hostId,
			this.lifetime.signal,
			this.knownCatalogHostIds,
		);
	}

	async machineIdentity(): Promise<{ host: string; session: string }> {
		const identity = await this.coreIdentity();
		return {
			host: this.remote ? identity.name : hostname(),
			session: identity.id,
		};
	}

	async directory(
		value: string | undefined,
		fallback: string,
	): Promise<string> {
		if (!this.remote) {
			throw new Error(
				"Use local directory resolution on the local Rex backend",
			);
		}
		const trimmed = value?.trim();
		if (!trimmed || trimmed === "~") return fallback || "~";
		// oxlint-disable-next-line no-control-regex -- Reject control characters in remote directory paths.
		if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
			throw new Error(
				"Remote Rex working directory cannot contain control characters",
			);
		}
		if (!trimmed.startsWith("/")) {
			throw new Error(
				`Remote Rex cwd must be an absolute path or omitted for the remote home directory (got ${JSON.stringify(trimmed)})`,
			);
		}
		return trimmed;
	}

	private async buildPane(
		sessionId: string,
		block: RexBlockSummary,
		binding: RexBlockBinding | undefined,
		externalBinding: RexExternalBinding | undefined,
		signal?: AbortSignal,
		requireStatus = true,
	): Promise<PaneInfo> {
		let agentStatus: AgentStatus = "unknown";
		let cwd: string | undefined;
		if (binding) {
			const [statusResult, pwdResult] = await Promise.allSettled([
				rexBlockCall(sessionId, block.block_id, "program_status", undefined, {
					...(this.server ? { server: this.server } : {}),
					timeoutMs: 5_000,
					...(signal ? { signal } : {}),
				}),
				rexBlockCall(sessionId, block.block_id, "pwd", undefined, {
					...(this.server ? { server: this.server } : {}),
					timeoutMs: 5_000,
					...(signal ? { signal } : {}),
				}),
			]);
			if (statusResult.status === "fulfilled")
				agentStatus = mapProgramStatus(readStatusRecords(statusResult.value));
			else if (requireStatus) throw statusResult.reason;
			if (pwdResult.status === "fulfilled")
				cwd = parsePwd(pwdResult.value["pwd"]);
		}
		const name =
			block.label && block.label !== "shell"
				? block.label
				: externalBinding?.name;
		return {
			pane_id: block.block_id,
			terminal_id: block.block_id,
			workspace_id: sessionId,
			...(block.window_id ? { tab_id: block.window_id } : {}),
			agent: binding ? "pi" : (externalBinding?.harness ?? null),
			agent_status: agentStatus,
			...(binding?.worker || externalBinding ? { worker: true as const } : {}),
			interactive_ready: Boolean(binding),
			launch_pending: false,
			...(cwd ? { cwd } : {}),
			...(block.label ? { label: block.label } : {}),
			...(name ? { name } : {}),
			...(binding
				? {
						agent_session: {
							agent: "pi",
							kind: "path" as const,
							source: "pi.session_file",
							value: binding.sessionFile,
						},
					}
				: {}),
		};
	}

	async snapshot(
		signal?: AbortSignal,
		watched?: ReadonlySet<string>,
	): Promise<SessionSnapshot> {
		const hostId = await this.ensureHostId(signal);
		const [bindings, externalBindings, sessions] = await Promise.all([
			this.remote
				? Promise.resolve(new Map<string, RexBlockBinding>())
				: readAllRexBlockBindings(hostId),
			this.remote
				? Promise.resolve(new Map<string, RexExternalBinding>())
				: readAllRexExternalBindings(hostId),
			rexSessionList(signal, this.server),
		]);
		const views = await Promise.all(
			sessions.map(async (session) => {
				try {
					return await rexSessionView(session.session_id, signal, this.server);
				} catch (error) {
					if (error instanceof RexError && error.kind === "session_not_found")
						return undefined;
					throw error;
				}
			}),
		);
		const workspaces: SessionSnapshot["workspaces"] = [];
		const tabs: SessionSnapshot["tabs"] = [];
		const paneTasks: Array<Promise<PaneInfo | undefined>> = [];
		for (const view of views) {
			if (!view) continue;
			workspaces.push({
				workspace_id: view.session_id,
				label: view.label || view.session_id,
			});
			for (const win of view.windows ?? []) {
				tabs.push({
					tab_id: win.window_id,
					workspace_id: view.session_id,
					label: win.label || win.window_id,
				});
				for (const layer of win.layers) {
					for (const block of layer.blocks) {
						if (block.host_id && block.host_id !== hostId) continue;
						if (watched?.has(block.block_id) && !bindings.has(block.block_id)) {
							paneTasks.push(
								(async () => {
									const state = await rexBlockCall(
										view.session_id,
										block.block_id,
										"process",
										undefined,
										{
											...(this.server ? { server: this.server } : {}),
											timeoutMs: 5000,
											...(signal ? { signal } : {}),
										},
									).catch((error) => {
										if (
											error instanceof RexError &&
											(error.kind === "not_found" ||
												error.kind === "session_not_found")
										)
											return undefined;
										throw error;
									});
									if (!state || (!state["child"] && state["last_exit"] != null))
										return undefined;
									return this.buildPane(
										view.session_id,
										{ ...block, window_id: win.window_id },
										undefined,
										externalBindings.get(block.block_id),
										signal,
									);
								})(),
							);
							continue;
						}
						paneTasks.push(
							this.buildPane(
								view.session_id,
								{ ...block, window_id: win.window_id },
								bindings.get(block.block_id),
								externalBindings.get(block.block_id),
								signal,
								watched?.has(block.block_id) ?? false,
							),
						);
					}
				}
			}
		}
		const panes = (await Promise.all(paneTasks)).filter(
			(pane) => pane !== undefined,
		);
		return {
			panes,
			agents: panes.filter((pane) => pane.agent === "pi"),
			tabs,
			workspaces,
		};
	}

	async getAgent(target: string, signal?: AbortSignal): Promise<PaneInfo> {
		const hostId = await this.ensureHostId(signal);
		if (isRexBlockId(target)) {
			const sessionId = await rexResolveBlockSession(
				target,
				signal,
				this.server,
			);
			if (!sessionId)
				throw new RexError(
					`No live Rex block matches ${JSON.stringify(target)}`,
					"not_found",
				);
			const [view, binding, externalBinding] = await Promise.all([
				rexSessionView(sessionId, signal, this.server),
				this.remote
					? Promise.resolve(undefined)
					: readRexBlockBinding(target, hostId),
				this.remote
					? Promise.resolve(undefined)
					: readRexExternalBinding(target, hostId),
			]);
			const located = findBlockInView(view, target);
			let block = located?.block;
			if (!block) {
				const blocks = await rexSessionListBlocks(
					sessionId,
					signal,
					this.server,
				);
				block = blocks.find((entry) => entry.block_id === target);
			}
			if (!block)
				throw new RexError(
					`No live Rex block matches ${JSON.stringify(target)}`,
					"not_found",
				);
			if (block.host_id && block.host_id !== hostId)
				throw new RexError(
					this.remote
						? `Rex block ${JSON.stringify(target)} does not belong to remote host ${JSON.stringify(this.remote.name)}`
						: `Rex block ${JSON.stringify(target)} does not belong to the local host`,
					"not_found",
				);
			return this.buildPane(sessionId, block, binding, externalBinding, signal);
		}
		const snapshot = await this.snapshot(signal);
		const matches = snapshot.agents.filter((agent) => agent.name === target);
		if (matches.length > 1)
			throw new Error("Agent name is ambiguous; use its Rex block ID");
		const agent = matches[0];
		if (!agent)
			throw new RexError(
				`No Pi agent matches ${JSON.stringify(target)}; use the exact block ID returned by spawn/find`,
				"not_found",
			);
		return agent;
	}

	async getLiveTerminal(
		target: string,
		signal?: AbortSignal,
	): Promise<PaneInfo | "closed"> {
		try {
			return await this.getAgent(target, signal);
		} catch (error) {
			if (
				error instanceof Error &&
				"kind" in error &&
				error.kind === "not_found"
			)
				return "closed";
			throw error;
		}
	}

	private async getPeerTerminal(blockId: string) {
		if (this.remote) {
			throw new Error(
				`Remote Rex host ${JSON.stringify(this.remote.name)} does not support Pi peer transport.`,
			);
		}
		if (!isRexBlockId(blockId))
			throw new Error("Use an exact Rex block ID from this machine");
		const hostId = await this.ensureHostId();
		const sessionId = await rexResolveBlockSession(blockId);
		if (!sessionId)
			throw new RexError(
				`No live Rex block matches ${JSON.stringify(blockId)}`,
				"not_found",
			);
		const [binding, externalBinding] = await Promise.all([
			readRexBlockBinding(blockId, hostId),
			readRexExternalBinding(blockId, hostId),
		]);
		return {
			pane_id: blockId,
			terminal_id: blockId,
			agent: binding ? "pi" : (externalBinding?.harness ?? null),
			...(binding
				? {
						agent_session: {
							agent: "pi",
							kind: "path" as const,
							source: "pi.session_file",
							value: binding.sessionFile,
						},
					}
				: {}),
		};
	}

	currentPane(signal?: AbortSignal): Promise<PaneInfo> {
		return this.getAgent(this.controllerBlockId, signal);
	}

	async readTerminal(
		blockId: string,
		lines: number,
		signal?: AbortSignal,
		sessionHint?: string,
	): Promise<{ text: string; truncated: boolean }> {
		const sessionId =
			sessionHint ??
			(await rexResolveBlockSession(blockId, signal, this.server));
		if (!sessionId)
			throw new RexError(
				`No live Rex block matches ${JSON.stringify(blockId)}`,
				"not_found",
			);
		const raw = await rexCapture(sessionId, blockId, {
			...(this.server ? { server: this.server } : {}),
			timeoutMs: 10_000,
			...(signal ? { signal } : {}),
		});
		if (lines <= 0) return { text: raw, truncated: false };
		const normalized = raw.replace(/\r?\n$/, "");
		const allLines = normalized ? normalized.split(/\r?\n/) : [];
		if (allLines.length <= lines) return { text: raw, truncated: false };
		return {
			text: allLines.slice(-lines).join("\n"),
			truncated: true,
		};
	}

	async focusBlock(sessionId: string, blockId: string): Promise<void> {
		await rexApiCall(
			"session.focus_block",
			{ session_id: sessionId, block_id: blockId },
			{
				...(this.server ? { server: this.server } : {}),
				sessionId,
				timeoutMs: 5_000,
			},
		);
	}

	async sendTerminalInput(
		blockId: string,
		input: TerminalInput,
		signal?: AbortSignal,
		sessionHint?: string,
	): Promise<void> {
		const sessionId =
			sessionHint ??
			(await rexResolveBlockSession(blockId, signal, this.server));
		if (!sessionId) throw new Error("Worker pane not found");
		const data =
			input.kind === "key"
				? input.key === "enter"
					? "\r"
					: "\x1b"
				: input.kind === "paste"
					? "\x1b[200~" + input.text + "\x1b[201~\r"
					: input.text + "\r";
		await rexBlockCall(
			sessionId,
			blockId,
			"write",
			{ data },
			{
				...(this.server ? { server: this.server } : {}),
				...(signal ? { signal } : {}),
			},
		);
	}

	async focusTerminal(pane: PaneInfo): Promise<void> {
		if (!pane.workspace_id) throw new Error("Missing Rex destination session");
		await this.focusBlock(pane.workspace_id, pane.terminal_id);
	}

	async closeTerminal(blockId: string, signal?: AbortSignal): Promise<void> {
		const sessionId = await rexResolveBlockSession(
			blockId,
			signal,
			this.server,
		);
		if (sessionId) await rexCloseBlock(sessionId, blockId, signal, this.server);
		untrackOwnedBlock(blockId, this.remote, this.hostId);
		if (!this.remote)
			await removeRexExternalBinding(blockId).catch(() => undefined);
	}

	async probeProcess(
		target: string,
		signal?: AbortSignal,
		hostId?: string,
	): Promise<ProcessProbe> {
		if (!target) return { status: "unknown" };
		const initial = await resolveRexSessionForProbe(
			target,
			signal,
			this.server,
		);
		if (initial.status !== "resolved") return initial;
		let sessionId = initial.sessionId;
		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				const [processInfo, blocks] = await Promise.all([
					rexBlockCall(sessionId, target, "process", undefined, {
						...(this.server ? { server: this.server } : {}),
						timeoutMs: 5_000,
						...(signal ? { signal } : {}),
					}),
					hostId
						? rexSessionListBlocks(sessionId, signal, this.server)
						: undefined,
				]);
				if (blocks) {
					const block = blocks.find((entry) => entry.block_id === target);
					if (!block || (block.host_id && block.host_id !== hostId))
						return { status: "unknown" };
				}
				return interpretRexProcess(processInfo);
			} catch (error) {
				if (signal?.aborted) throw signal.reason;
				if (!isRexNotFound(error) || attempt > 0)
					return { status: "unknown", error };
				// Stale session is not proof of exit after a block move; re-resolve the target.
				const retry = await resolveRexSessionForProbe(
					target,
					signal,
					this.server,
				);
				if (retry.status === "exited") return { status: "exited" };
				if (retry.status !== "resolved" || retry.sessionId === sessionId)
					return retry.status === "unknown"
						? retry
						: { status: "unknown", error };
				sessionId = retry.sessionId;
			}
		}
		return { status: "unknown" };
	}

	hasRequiredProcessIdentity(identity: Partial<ProcessIdentity>): boolean {
		return isPositiveSafeInt(identity.pid);
	}

	async startAgent(
		params: StartAgentParams,
		cwd: string,
		args: string[],
		signal?: AbortSignal,
		external?: ResolvedHarness,
	): Promise<StartedAgent> {
		signal?.throwIfAborted();
		if (this.remote && !external) {
			throw new UnstartedAgentLaunchError(
				`Remote Rex host ${JSON.stringify(this.remote.name)} does not support spawning Pi workers. Use Herdr Core for remote Pi workers, or spawn an external worker (AGY/Claude).`,
			);
		}
		const placement = params.placement ?? "terminal";
		if (
			this.remote
				? placement !== "new_tab" &&
					placement !== "terminal" &&
					placement !== "new_workspace"
				: placement !== "new_tab" && placement !== "terminal"
		)
			throw new UnstartedAgentLaunchError(
				this.remote
					? "Choose terminal, new_tab, or new_workspace placement for remote Rex"
					: "Choose terminal or new_tab placement for Rex",
			);
		// Re-verify remote host identity before placing a new worker so a reassigned
		// catalogue label cannot launch on a different server.
		const hostId = this.remote
			? await (async () => {
					const status = await rexServerStatus(signal, this.server);
					this.verifyRemoteHostId(status);
					this.hostId = status.host_id;
					return status.host_id;
				})()
			: await this.ensureHostId(signal);
		const harness = external ?? {
			kind: "pi" as const,
			command: [await piExecutable(cwd), ...args],
		};
		signal?.throwIfAborted();
		const remoteExplicitCwd =
			this.remote && cwd && cwd !== "~" ? cwd : undefined;
		const blockNode = this.remote
			? {
					block: {
						flavor: REX_SHELL_FLAVOR,
						label: params.name,
						options: {
							// Let the remote login shell resolve PATH without running interactive startup prompts.
							login: true,
							interactive: false,
							command: harness.command,
							...(remoteExplicitCwd ? { cwd: remoteExplicitCwd } : {}),
							// Never copy local PATH or store secrets in persisted Rex block options.
							env: {
								...(external?.env ?? {}),
								HC_TERMINAL_SOCKET: null,
								HC_TERMINAL_ID: null,
							},
							size: { columns: 120, rows: 40 },
							exit: { on_completion: false },
						},
					},
				}
			: {
					block: {
						flavor: REX_SHELL_FLAVOR,
						label: params.name,
						options: {
							// The terminal flavor is the PTY. A login shell's interactive startup can prompt before Pi.
							shell: "none",
							command: harness.command,
							cwd,
							// Rex persists block options. Never copy the controller environment.
							env: {
								PATH: process.env["PATH"],
								...(external?.env ?? {}),
								HC_TERMINAL_SOCKET: null,
								HC_TERMINAL_ID: null,
							},
							size: { columns: 120, rows: 40 },
							exit: { on_completion: false },
						},
					},
				};
		const { sessionId, blockId } = await this.enqueueAgentsPlacement(
			async () => {
				this.lifetime.signal.throwIfAborted();
				signal?.throwIfAborted();
				const placed = await this.placeWorker(blockNode, params, signal);
				if (!params.outliveParent)
					trackOwnedBlock(placed.blockId, this.remote, hostId);
				return placed;
			},
		);
		const cleanup = { id: blockId, sessionId };
		try {
			signal?.throwIfAborted();
			if (harness.kind !== "pi") {
				const { agent, processIdentity } = await this.waitExternal(
					blockId,
					sessionId,
					hostId,
					harness.kind,
					signal,
					params.name,
				);
				signal?.throwIfAborted();
				return {
					agent: { ...agent, cwd },
					id: blockId,
					cleanup,
					processIdentity,
				};
			}
			const agent = await this.waitReady(blockId, sessionId, hostId, signal);
			signal?.throwIfAborted();
			return { agent: { ...agent, cwd }, id: blockId, cleanup };
		} catch (error) {
			return rollbackCreatedLocation(this, cleanup, error);
		}
	}

	private enqueueAgentsPlacement<T>(task: () => Promise<T>): Promise<T> {
		const run = (owner[placementKey] ?? Promise.resolve()).then(task);
		owner[placementKey] = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	private async placeWorker(
		blockNode: Record<string, unknown>,
		params: StartAgentParams,
		signal?: AbortSignal,
	): Promise<{ sessionId: string; blockId: string }> {
		if (this.remote) {
			return this.placeRemoteWorker(blockNode, params, signal);
		}
		const sessionId = await rexResolveBlockSession(
			this.controllerBlockId,
			signal,
			this.server,
		);
		if (!sessionId) {
			throw new RexError(
				"REX_BLOCK (" +
					this.controllerBlockId +
					") is not a live block on the local Rex server",
				"unavailable",
			);
		}
		const requested = params.workspace?.trim();
		if (requested && requested !== sessionId) {
			throw new UnstartedAgentLaunchError(
				"Rex workers stay in the visible session. A separate workspace is not shown as a tab.",
			);
		}
		if (params.placement === "new_tab") {
			const created = await rexApiCall(
				"session.new_window",
				{
					session_id: sessionId,
					window_label: params.name,
					focus: false,
					layout: blockNode,
				},
				{ sessionId, timeoutMs: 10_000 },
			);
			const windowId = created["window_id"];
			const ids = extractBlockIds(created);
			if (typeof windowId !== "string" || !windowId || ids.length === 0) {
				throw new Error(
					"Rex did not create the agents tab. Inspect the session before retrying.",
				);
			}
			return { sessionId, blockId: ids[0]! };
		}
		const view = await rexSessionView(sessionId, signal);
		const windowId = findBlockInView(view, this.controllerBlockId)?.windowId;
		const existing = view.windows?.find((win) => win.window_id === windowId);
		if (!existing)
			throw new UnstartedAgentLaunchError(
				"Cannot locate the controller’s Rex tab",
			);
		return this.placeFloatingWorker(
			sessionId,
			existing.window_id,
			blockNode,
			signal,
		);
	}

	private async placeRemoteWorker(
		blockNode: Record<string, unknown>,
		params: StartAgentParams,
		signal?: AbortSignal,
	): Promise<{ sessionId: string; blockId: string }> {
		const serverOptions = {
			...(this.server ? { server: this.server } : {}),
			timeoutMs: 10_000,
		};
		const requested = params.workspace?.trim();
		if (params.placement === "new_workspace") {
			signal?.throwIfAborted();
			const created = await rexApiCall(
				"session.create",
				{
					label: requested || params.name,
					initial_windows: [{ window_label: params.name, layout: blockNode }],
				},
				serverOptions,
			);
			const placed = extractCreatedSessionBlock(created);
			if (!placed) {
				throw new Error(
					`Remote Rex host ${JSON.stringify(this.remote?.name)} did not return a session and block ID.`,
				);
			}
			return placed;
		}
		const sessions = await rexSessionList(signal, this.server);
		let targetSession: (typeof sessions)[number] | undefined;
		if (requested) {
			targetSession = sessions.find(
				(session) => session.session_id === requested,
			);
			if (!targetSession) {
				const labelMatches = sessions.filter(
					(session) => session.label === requested,
				);
				if (labelMatches.length > 1) {
					throw new UnstartedAgentLaunchError(
						`Ambiguous Rex workspace label ${JSON.stringify(requested)} on ${JSON.stringify(this.remote?.name)}; specify a session ID (${labelMatches.map((s) => s.session_id).join(", ")}).`,
					);
				}
				targetSession = labelMatches[0];
			}
		} else {
			targetSession = sessions[0];
		}
		if (requested && !targetSession) {
			throw new UnstartedAgentLaunchError(
				`No Rex session matches workspace ${JSON.stringify(requested)} on ${JSON.stringify(this.remote?.name)}`,
			);
		}
		if (!targetSession) {
			signal?.throwIfAborted();
			const created = await rexApiCall(
				"session.create",
				{
					label: "shepherdr",
					initial_windows: [{ window_label: params.name, layout: blockNode }],
				},
				serverOptions,
			);
			const placed = extractCreatedSessionBlock(created);
			if (!placed) {
				throw new Error(
					`Remote Rex host ${JSON.stringify(this.remote?.name)} did not create a session for the worker.`,
				);
			}
			return placed;
		}
		const sessionId = targetSession.session_id;
		if (params.placement === "new_tab") {
			signal?.throwIfAborted();
			const created = await rexApiCall(
				"session.new_window",
				{
					session_id: sessionId,
					window_label: params.name,
					focus: false,
					layout: blockNode,
				},
				{ ...serverOptions, sessionId },
			);
			const windowId = created["window_id"];
			const ids = extractBlockIds(created);
			if (typeof windowId !== "string" || !windowId || ids.length === 0) {
				throw new Error(
					`Remote Rex host ${JSON.stringify(this.remote?.name)} did not create the worker tab.`,
				);
			}
			return { sessionId, blockId: ids[0]! };
		}
		const view = await rexSessionView(sessionId, signal, this.server);
		const targetWindow = (view.windows ?? []).find(
			(win) => win.tiled_blocks.length > 0,
		);
		if (!targetWindow) {
			signal?.throwIfAborted();
			const created = await rexApiCall(
				"session.new_window",
				{
					session_id: sessionId,
					window_label: params.name,
					focus: false,
					layout: blockNode,
				},
				{ ...serverOptions, sessionId },
			);
			const ids = extractBlockIds(created);
			if (ids.length === 0) {
				throw new Error(
					`Remote Rex host ${JSON.stringify(this.remote?.name)} did not create the worker block.`,
				);
			}
			return { sessionId, blockId: ids[0]! };
		}
		return this.placeFloatingWorker(
			sessionId,
			targetWindow.window_id,
			blockNode,
			signal,
		);
	}

	private async placeFloatingWorker(
		sessionId: string,
		windowId: string,
		layout: Record<string, unknown>,
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		const options = {
			sessionId,
			timeoutMs: 10_000,
			...(this.server ? { server: this.server } : {}),
		};
		const created = await rexApiCall(
			"session.new_layer",
			{
				session_id: sessionId,
				window_id: windowId,
				bounds: [0.1, 0.1, 0.8, 0.8],
				focus: false,
				layout,
			},
			options,
		);
		const [blockId] = extractBlockIds(created);
		if (!blockId)
			throw new Error(
				"Rex returned no worker block ID; inspect the session before retrying.",
			);
		try {
			const layerId = created["layer_id"];
			if (typeof layerId !== "string" || !layerId)
				throw new Error("Rex returned no worker layer ID.");
			await rexApiCall(
				"session.set_layer_state",
				{
					session_id: sessionId,
					layer_id: layerId,
					state: "minimized",
				},
				options,
			);
			return { sessionId, blockId };
		} catch (error) {
			await rexCloseBlock(sessionId, blockId, undefined, this.server).catch(
				() => undefined,
			);
			throw error;
		}
	}

	private async waitExternal(
		blockId: string,
		sessionId: string,
		hostId: string,
		harness: ExternalHarnessKind,
		signal?: AbortSignal,
		name?: string,
	): Promise<{ agent: PaneInfo; processIdentity: ProcessIdentity }> {
		const deadline = Date.now() + 30_000;
		while (Date.now() < deadline) {
			signal?.throwIfAborted();
			const processInfo = await rexBlockCall(
				sessionId,
				blockId,
				"process",
				undefined,
				{
					...(this.server ? { server: this.server } : {}),
					timeoutMs: 5_000,
					...(signal ? { signal } : {}),
				},
			).catch((error) => {
				if (signal?.aborted) throw signal.reason;
				if (isRexNotFound(error)) {
					throw new Error(
						"Rex block " + blockId + " closed before " + harness + " was ready",
					);
				}
				return undefined;
			});
			if (processInfo?.["last_exit"] != null) {
				throw new Error(
					"Rex block " + blockId + " exited before " + harness + " was ready",
				);
			}
			const child = processInfo?.["child"];
			if (isPlainObject(child) && isPositiveSafeInt(child["pid"])) {
				const pid = child["pid"];
				if (!this.remote) {
					await publishRexExternalBinding({
						blockId,
						hostId,
						harness,
						...(name ? { name } : {}),
						pid,
					});
				}
				return {
					agent: {
						pane_id: blockId,
						terminal_id: blockId,
						workspace_id: sessionId,
						agent: harness,
						agent_status: "unknown",
						worker: true,
						...(name ? { name } : {}),
						interactive_ready: false,
						launch_pending: false,
					},
					processIdentity: { pid },
				};
			}
			await delay(500, undefined, { ...(signal ? { signal } : {}) });
		}
		throw new Error(
			"Timed out waiting for " + harness + " in Rex block " + blockId,
		);
	}

	private async waitReady(
		blockId: string,
		sessionId: string,
		hostId: string,
		signal?: AbortSignal,
	): Promise<PaneInfo> {
		const dir = rexBlockBindingDir();
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const targetFile = basename(rexBlockBindingPath(blockId));
		const abort = new AbortController();
		let settled = false;
		let resolve!: (agent: PaneInfo) => void;
		let reject!: (error: unknown) => void;
		const ready = new Promise<PaneInfo>((yes, no) => {
			resolve = yes;
			reject = no;
		});
		const fail = (error: unknown) => {
			if (settled) return;
			settled = true;
			reject(error);
		};
		const succeed = (agent: PaneInfo) => {
			if (settled) return;
			settled = true;
			resolve(agent);
		};
		const onAbort = () =>
			fail(signal?.reason ?? new Error("Agent launch cancelled"));
		signal?.addEventListener("abort", onAbort, { once: true });
		if (signal?.aborted) onAbort();
		const timer = setTimeout(
			() =>
				fail(
					new Error(
						`Timed out waiting for Rex block ${blockId} to publish its Pi session; inspect its output`,
					),
				),
			30_000,
		);
		let retry: ReturnType<typeof setTimeout> | undefined;
		let checking = false;
		let recheck = false;
		const checkBinding = async () => {
			if (settled || abort.signal.aborted) return;
			if (checking) {
				recheck = true;
				return;
			}
			checking = true;
			try {
				do {
					recheck = false;
					const binding = await readRexBlockBinding(blockId, hostId);
					if (!binding || settled || abort.signal.aborted) continue;
					const pane = await this.getAgent(blockId, abort.signal);
					succeed(pane);
					return;
				} while (recheck && !settled && !abort.signal.aborted);
			} catch (error) {
				if (error instanceof RexError && error.kind === "not_found") {
					fail(
						new Error(
							`Rex block ${blockId} exited before publishing its Pi session`,
						),
					);
				} else if (!settled && !abort.signal.aborted) {
					clearTimeout(retry);
					retry = setTimeout(() => void checkBinding(), 250);
				}
			} finally {
				checking = false;
			}
		};
		const watcher = watch(dir, (_event, file) => {
			if (file === null || file === targetFile) void checkBinding();
		});
		watcher.on("error", () => undefined);
		const stream = spawnRexEvents({
			sessionId,
			signal: abort.signal,
			onEvent: (event) => {
				if (settled) return;
				if (event.type === "block_closed" && event.blockId === blockId) {
					fail(
						new Error(
							`Rex block ${blockId} closed before publishing its Pi session`,
						),
					);
					return;
				}
				if (event.type === "block_event" && event.blockId === blockId) {
					if (event.name === "child_exited") {
						const exitError =
							typeof event.payload["error"] === "string"
								? ` (${event.payload["error"]})`
								: "";
						fail(
							new Error(
								`Rex block ${blockId} exited before publishing its Pi session${exitError}`,
							),
						);
						return;
					}
					if (event.name === "program_status_changed") {
						const record =
							event.payload["record"] &&
							typeof event.payload["record"] === "object"
								? (event.payload["record"] as Record<string, unknown>)
								: undefined;
						if (record?.["state"] === "blocked") {
							void checkBinding();
						} else if (record?.["state"] === "error") {
							fail(
								new Error(
									`Rex block ${blockId} reported an error during startup; inspect its output`,
								),
							);
						}
					}
				}
			},
		});
		void stream.closed.then(async (error) => {
			if (settled || abort.signal.aborted) return;
			const liveSession = await rexResolveBlockSession(
				blockId,
				abort.signal,
			).catch(() => undefined);
			if (!liveSession) {
				fail(
					new Error(
						`Rex block ${blockId} exited before publishing its Pi session`,
					),
				);
			} else if (error) {
				void checkBinding();
			}
		});
		void rexResolveBlockSession(blockId, abort.signal)
			.then((liveSession) => {
				if (!liveSession)
					fail(
						new Error(
							`Rex block ${blockId} exited before publishing its Pi session`,
						),
					);
			})
			.catch(() => undefined);
		void checkBinding();
		try {
			return await ready;
		} finally {
			settled = true;
			clearTimeout(timer);
			clearTimeout(retry);
			signal?.removeEventListener("abort", onAbort);
			watcher.close();
			abort.abort();
			stream.close();
		}
	}

	async subscribe(
		targets: Iterable<string> | ReadonlySet<string>,
		onChange: () => void,
		onDisconnect: (error?: Error) => void,
		signal?: AbortSignal,
		options?: { exitOnly?: boolean },
	): Promise<() => void> {
		let closed = false;
		const watched = targets instanceof Set ? targets : new Set(targets);
		const exitOnly = options?.exitOnly === true;
		const shouldNotify = (event: RexEventEnvelope): boolean => {
			if (IGNORED_SESSION_EVENTS.has(event.type)) return false;
			if (event.type === "block_event") {
				return Boolean(
					event.blockId &&
					watched.has(event.blockId) &&
					event.name &&
					(exitOnly
						? event.name === "child_exited"
						: RELEVANT_BLOCK_EVENTS.has(event.name)),
				);
			}
			if (event.type === "block_closed" || event.type === "block_owner_changed")
				return Boolean(event.blockId && watched.has(event.blockId));
			return !exitOnly;
		};
		const stream = spawnRexEvents({
			...(this.server ? { server: this.server } : {}),
			...(signal ? { signal } : {}),
			onEvent: (event) => {
				if (!closed && shouldNotify(event)) onChange();
			},
		});
		this.eventStreams.add(stream);
		const stop = () => {
			closed = true;
			this.eventStreams.delete(stream);
			stream.close();
		};
		void stream.closed.then((error) => {
			this.eventStreams.delete(stream);
			if (!closed && !signal?.aborted && !this.lifetime.signal.aborted)
				onDisconnect(error);
		});
		return stop;
	}
}
