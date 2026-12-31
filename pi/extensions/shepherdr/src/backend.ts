import type { CoreAdmission } from "./core/admission.js";
import type { CoreMachine } from "./core/machines.js";
import type { ResolvedHarness } from "./harness.js";
import type { StartAgentParams, StartedAgent } from "./launch-contract.js";
import type { AssistantReader } from "./session-reader.js";
import type {
	ExtensionReply,
	FocusRequest,
	PaneInfo,
	PeerChannel,
	PeerCommand,
	PeerDelivery,
	PeerMessage,
	SessionSnapshot,
} from "./types.js";

export type TerminalBackendKind = "core" | "rex";

export interface ProcessIdentity {
	pid: number;
	createdMs?: number;
}

export type ProcessState = "live" | "exited" | "unknown";

export type ProcessProbe =
	| { status: "live"; identity: ProcessIdentity }
	| { status: "exited" }
	| { status: "unknown"; error?: unknown };

export type TerminalInput =
	| { kind: "paste"; text: string }
	| { kind: "line"; text: string }
	| { kind: "key"; key: "enter" | "esc" };

export function isPositiveSafeInt(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isNonNegativeSafeInt(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function compareProcessIdentity(
	expected: ProcessIdentity,
	actual: ProcessIdentity,
): ProcessState {
	if (actual.pid !== expected.pid) return "exited";
	if (expected.createdMs !== undefined) {
		if (actual.createdMs === undefined) return "unknown";
		if (actual.createdMs !== expected.createdMs) return "exited";
	}
	return "live";
}

export async function checkProcessState(
	client: TerminalBackend,
	target: string,
	identity: ProcessIdentity,
	signal?: AbortSignal,
	hostId?: string,
): Promise<ProcessState> {
	if (!target || !isPositiveSafeInt(identity.pid)) return "unknown";
	if (
		identity.createdMs !== undefined &&
		!isNonNegativeSafeInt(identity.createdMs)
	)
		return "unknown";
	const probed = await client.probeProcess(target, signal, hostId);
	if (probed.status !== "live") return probed.status;
	return compareProcessIdentity(identity, probed.identity);
}

/** Optional Pi-only peer messaging, session reading, and context relay transport. */
export interface PiPeerTransport {
	readRemoteProfile?(name: string, signal: AbortSignal): Promise<string>;
	readonly reader: AssistantReader | undefined;
	readonly supportsContextRelay: boolean;
	requestContext(
		path: string,
		request: unknown,
		signal?: AbortSignal,
	): Promise<unknown>;
	readSavedSession(
		path: string,
		history: boolean,
		signal?: AbortSignal,
	): Promise<unknown>;
	sessionHeader(
		path: string,
		signal?: AbortSignal,
	): Promise<{ id: string; cwd: string }>;
	findSavedSessions(threadId: string, signal?: AbortSignal): Promise<unknown>;
	startContextRelay(
		threadId: string,
		routeId: string,
		handler: (request: unknown, signal: AbortSignal) => Promise<unknown>,
		onFailure?: (error: Error) => void,
	): Promise<void>;
	contextRelayPath(): string;
	sendMessage(agent: PaneInfo, message: PeerMessage): Promise<PeerDelivery>;
	commands(agent: PaneInfo): Promise<PeerCommand[]>;
	replyExtension(agent: PaneInfo, reply: ExtensionReply): Promise<string>;
	focus(agent: PaneInfo, request: FocusRequest): Promise<unknown>;
	openFocusChannel(
		agent: PaneInfo,
		request: FocusRequest,
	): Promise<PeerChannel>;
}

/** Plane 1: terminal lifecycle, I/O, focus, process identity, and event stream. */
export interface TerminalBackend {
	readonly kind: TerminalBackendKind;
	readonly displayName: "Core" | "Rex";
	readonly operatorPrefix: "hc" | "rex";
	readonly helpCommand: "hc --skill" | "rex --help";
	readonly remote: CoreMachine | undefined;
	readonly admission: CoreAdmission;
	readonly requiresSameWorkspaceForFocus: boolean;
	close(): void;
	coreIdentity(): Promise<{ id: string; name: string }>;
	machineIdentity(): Promise<{ host: string; session: string }>;
	machines(): Promise<CoreMachine[]>;
	directory(value: string | undefined, fallback: string): Promise<string>;
	snapshot(
		signal?: AbortSignal,
		watched?: ReadonlySet<string>,
	): Promise<SessionSnapshot>;
	getAgent(target: string, signal?: AbortSignal): Promise<PaneInfo>;
	getLiveTerminal(
		target: string,
		signal?: AbortSignal,
	): Promise<PaneInfo | "closed">;
	currentPane(signal?: AbortSignal): Promise<PaneInfo>;
	readTerminal(
		terminal: string,
		lines: number,
		signal?: AbortSignal,
		sessionHint?: string,
	): Promise<{ text: string; truncated: boolean }>;
	sendTerminalInput(
		terminal: string,
		input: TerminalInput,
		signal?: AbortSignal,
		sessionHint?: string,
	): Promise<void>;
	focusTerminal(pane: PaneInfo): Promise<void>;
	closeTerminal(terminal: string, signal?: AbortSignal): Promise<void>;
	startAgent(
		params: StartAgentParams,
		cwd: string,
		args: string[],
		signal?: AbortSignal,
		external?: ResolvedHarness,
	): Promise<StartedAgent>;
	probeProcess(
		target: string,
		signal?: AbortSignal,
		hostId?: string,
	): Promise<ProcessProbe>;
	hasRequiredProcessIdentity(identity: Partial<ProcessIdentity>): boolean;
	subscribe(
		targets: Iterable<string> | ReadonlySet<string>,
		onChange: () => void,
		onDisconnect: (error?: Error) => void,
		signal?: AbortSignal,
		options?: { exitOnly?: boolean },
	): Promise<() => void>;
}

export interface BackendConnection extends TerminalBackend {
	readonly piPeer: PiPeerTransport | undefined;
}

export function requirePiPeer(client: BackendConnection): PiPeerTransport {
	if (!client.piPeer) {
		const target = client.remote
			? `Remote ${client.displayName} host ${JSON.stringify(client.remote.name)}`
			: `${client.displayName} target`;
		throw new Error(
			`${target} does not support Pi peer operations (Pi spawn, peer messaging, context sharing, or saved sessions). Use Herdr Core for remote Pi workers, or use Hub-connected external workers (AGY/Claude) and terminal reads.`,
		);
	}
	return client.piPeer;
}
