import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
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

export interface TerminalMachine {
	id: string;
	name: string;
	host: string;
	session: string;
	state: string;
}

export interface TerminalIdentity {
	id: string;
	name: string;
}

export interface TerminalReadResult {
	text: string;
	truncated: boolean;
}

export interface TerminalBackend {
	readonly operatorPrefix: string;
	readonly isRemote: boolean;
	readonly selfTerminalId: string | undefined;
	close(): void;
	localIdentity(): Promise<TerminalIdentity>;
	machineIdentity(): Promise<{ host: string; session: string }>;
	machines(): Promise<TerminalMachine[]>;
	getSnapshot(): Promise<SessionSnapshot>;
	getAgent(target: string): Promise<PaneInfo>;
	getCurrentPane(): Promise<PaneInfo>;
	inspectTerminal(terminalId: string): Promise<PaneInfo | "closed">;
	readTerminal(terminalId: string, lines: number): Promise<TerminalReadResult>;
	startAgent(
		params: StartAgentParams,
		cwd: string,
		args: string[],
		signal?: AbortSignal,
	): Promise<StartedAgent>;
	closeTerminal(terminalId: string): Promise<void>;
	/** Retain the live set: the monitor changes its members without resubscribing. */
	subscribe(
		targets: ReadonlySet<string>,
		onChange: () => void,
		onDisconnect: (error?: Error) => void,
		signal?: AbortSignal,
	): Promise<() => void>;
	peekTerminal(
		viewer: string | undefined,
		coordinator: string,
		destination: string,
		signal: AbortSignal,
	): Promise<void>;
	focusWindow(terminalId: string): Promise<void>;
	directory(value: string | undefined, fallback: string): Promise<string>;
}

interface PeerTransport {
	sendMessage(agent: PaneInfo, message: PeerMessage): Promise<PeerDelivery>;
	commands(agent: PaneInfo): Promise<PeerCommand[]>;
	replyExtension(agent: PaneInfo, reply: ExtensionReply): Promise<string>;
	focus(agent: PaneInfo, request: FocusRequest): Promise<unknown>;
	openFocusChannel(
		agent: PaneInfo,
		request: FocusRequest,
	): Promise<PeerChannel>;
}

export interface ContextRelayTransport {
	readonly reader: AssistantReader | undefined;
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
}

export type TerminalClient = TerminalBackend &
	PeerTransport &
	ContextRelayTransport;

export interface TerminalHost {
	readonly requiredMessage: string;
	isAvailable(): boolean;
	tuiTerminalId(ctx: ExtensionContext): string | undefined;
	promptGuidelines(): string[];
	registerStatus(pi: ExtensionAPI): void;
	publishSession(
		ctx: ExtensionContext,
		sessionFile: string,
		worker: boolean,
	): Promise<(() => Promise<void>) | undefined>;
	connectLocal(): TerminalClient;
	connectRemote(
		machine: TerminalMachine,
		onNotice?: (message: string) => void,
		onTransportLoss?: (error: Error) => void,
	): TerminalClient;
}

export function sessionPath(
	agent: Pick<PaneInfo, "agent_session">,
): string | undefined {
	return agent.agent_session?.kind === "path"
		? agent.agent_session.value
		: undefined;
}

export async function resolvePiAgent(
	backend: TerminalBackend,
	target: string,
): Promise<PaneInfo> {
	const agent = await backend.getAgent(target);
	if (agent.agent !== "pi")
		throw new Error(
			`No supported agent session at ${target}. For any other agent, use ${backend.operatorPrefix} --skill.`,
		);
	return agent;
}
