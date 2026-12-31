import { hostname } from "node:os";
import {
	type BackendConnection,
	isNonNegativeSafeInt,
	isPositiveSafeInt,
	type PiPeerTransport,
	type ProcessIdentity,
	type ProcessProbe,
	type TerminalInput,
} from "../backend.js";
import type { ResolvedHarness } from "../harness.js";
import {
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
	readPeerCommands,
	sendPeerCommands,
	sendPeerExtensionReply,
	sendPeerFocus,
	sendPeerMessage,
} from "../remote/shepherdr-peer.mjs";
import { readSessionHeader } from "../remote/shepherdr-session.mjs";
import type {
	ExtensionReply,
	FocusRequest,
	PaneInfo,
	PeerChannel,
	PeerMessage,
	SessionView,
} from "../types.js";
import type { AssistantReader } from "../session-reader.js";
import { CoreAdmission } from "./admission.js";
import { CoreClient } from "./client.js";
import { openCoreFocusChannel } from "./focus-channel.js";
import { focusCoreWindow } from "./focus-window.js";
import { type CoreMachine, coreMachines } from "./machines.js";
import { object } from "./protocol.js";
import { RemoteCoreEndpoint } from "./remote-endpoint.js";
import { startCoreAgent } from "./spawn.js";
import { terminalPane, terminalSnapshot } from "./terminal.js";
import { terminalPeer } from "./terminal-peer.mjs";

export const CORE_REQUIRED =
	"Agent operations require Herdr Core 0.1.18+. Legacy Herdr TUI is unsupported. Ask the user to start this session in a fresh Core terminal. Call agents with {} to list actions or { commands: true } to list this session's slash commands. /herdr settings remain available. Last legacy Shepherdr: 0.2.27, unmaintained source for forks: https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/5ede06bdc32da2b513f0709966af1f32908f243c/packages/pi-shepherdr";

const IGNORED_CORE_EVENTS = new Set(["doc", "title", "size", "foreground"]);
const EXIT_CORE_EVENTS = new Set([
	"finished",
	"lost",
	"removed",
	"created",
	"restarted",
]);
const CORE_ENDED_REASONS = new Set([
	"holder_lost",
	"stopped_by_restart",
	"server_stop",
	"host_shutdown",
	"signaled",
]);

export class CoreConnection implements BackendConnection, PiPeerTransport {
	readonly kind = "core" as const;
	readonly displayName = "Core" as const;
	readonly operatorPrefix = "hc" as const;
	readonly helpCommand = "hc --skill" as const;
	readonly requiresSameWorkspaceForFocus = false;
	private readonly peer = terminalPeer((method, params) =>
		this.core.request(method, params),
	);
	private readonly lifetime = new AbortController();
	private readonly focusChannels = new Set<PeerChannel>();
	readonly socketPath: string;
	readonly core: CoreClient | RemoteCoreEndpoint;
	readonly remote: CoreMachine | undefined;
	readonly reader: CoreRemoteReader | undefined;
	readonly admission: CoreAdmission;
	readonly supportsContextRelay: boolean;
	readonly piPeer: PiPeerTransport = this;
	constructor(
		socketPath = process.env["HC_TERMINAL_SOCKET"],
		remote?: CoreMachine,
		onNotice?: (message: string) => void,
		onTransportLoss?: (error: Error) => void,
	) {
		if (!socketPath) throw new Error(CORE_REQUIRED);
		this.remote = remote;
		this.socketPath = socketPath;
		this.admission = new CoreAdmission(socketPath, remote?.id);
		this.core = remote
			? new RemoteCoreEndpoint(
					socketPath,
					remote,
					this.admission,
					onNotice,
					onTransportLoss,
				)
			: new CoreClient(socketPath);
		this.reader =
			this.core instanceof RemoteCoreEndpoint
				? new CoreRemoteReader(this.core)
				: undefined;
		this.supportsContextRelay = this.core instanceof RemoteCoreEndpoint;
	}
	close(): void {
		this.lifetime.abort();
		this.admission.close();
		for (const channel of this.focusChannels) channel.close();
		this.focusChannels.clear();
		this.core.close();
	}
	async coreIdentity() {
		const hello = object(await this.core.request("hello"));
		const version =
			typeof hello["version"] === "string"
				? /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(hello["version"])
				: null;
		if (
			!version ||
			!(
				Number(version[1]) > 0 ||
				Number(version[2]) > 1 ||
				(Number(version[2]) === 1 && Number(version[3]) >= 18)
			)
		)
			throw new Error(
				"Shepherdr requires Herdr Core 0.1.18 or newer; update Core on this machine and reconnect",
			);
		const core = object(hello["core"]);
		if (typeof core["id"] !== "string" || !core["id"])
			throw new Error("Core returned no stable identity");
		if (typeof core["name"] !== "string" || !core["name"].trim())
			throw new Error("Core returned no machine name");
		return { id: core["id"], name: core["name"] };
	}
	machines(): Promise<CoreMachine[]> {
		return coreMachines(this.core);
	}
	async machineIdentity() {
		const core = await this.coreIdentity();
		return {
			host: this.remote ? core.name : hostname(),
			session: core.id,
		};
	}
	requestContext(path: string, request: unknown, signal?: AbortSignal) {
		if (this.core instanceof RemoteCoreEndpoint)
			return this.core.call(
				{ op: "context", path, request },
				{ timeoutMs: 36_000, ...(signal ? { signal } : {}) },
			);
		return requestContext(path, request, signal);
	}
	async readSavedSession(
		path: string,
		history: boolean,
		signal?: AbortSignal,
	): Promise<unknown> {
		if (this.core instanceof RemoteCoreEndpoint)
			return this.core.readSavedSession(path, history, signal);
		return this.admission.run(
			"bulk",
			() => readSavedNotesSession(path, signal, history),
			signal,
		);
	}
	async sessionHeader(
		path: string,
		signal?: AbortSignal,
	): Promise<{ id: string; cwd: string }> {
		signal?.throwIfAborted();
		if (!(this.core instanceof RemoteCoreEndpoint))
			return readSessionHeader(path);
		const header = object(
			await this.core.call(
				{ op: "session_header", path },
				{ ...(signal ? { signal } : {}) },
			),
		);
		if (typeof header["id"] !== "string" || typeof header["cwd"] !== "string")
			throw new Error(
				"Saved worker session identity is unavailable; open its saved session manually",
			);
		return { id: header["id"], cwd: header["cwd"] };
	}
	async findSavedSessions(
		threadId: string,
		signal?: AbortSignal,
	): Promise<unknown> {
		signal?.throwIfAborted();
		if (this.core instanceof RemoteCoreEndpoint)
			return this.core.call(
				{ op: "find_saved_sessions", threadId },
				{ ...(signal ? { signal } : {}) },
			);
		return this.admission.run(
			"bulk",
			() => findSavedNotesSessions(threadId, signal),
			signal,
		);
	}
	async startContextRelay(
		threadId: string,
		_routeId: string,
		handler: (request: unknown, signal: AbortSignal) => Promise<unknown>,
		onFailure: (error: Error) => void = () => {},
	): Promise<void> {
		if (!(this.core instanceof RemoteCoreEndpoint))
			throw new Error("Local context routes use the controller session");
		this.lifetime.signal.throwIfAborted();
		await this.core.bridge.startContextRelay(threadId, handler, onFailure);
	}
	contextRelayPath(): string {
		if (!(this.core instanceof RemoteCoreEndpoint))
			throw new Error(
				"Shared context relay is unavailable. In the controller session, run /herdr and select Status → Refresh and reconnect.",
			);
		return this.core.bridge.contextRelayPath();
	}
	async readRemoteProfile(name: string, signal: AbortSignal): Promise<string> {
		if (!(this.core instanceof RemoteCoreEndpoint))
			throw new Error("Expected a remote Core for profile lookup");
		const raw = await this.core.call({ op: "profile", name }, { signal });
		if (typeof raw !== "string")
			throw new Error("Remote Core returned no profile");
		return raw;
	}
	async directory(
		value: string | undefined,
		fallback: string,
	): Promise<string> {
		if (!(this.core instanceof RemoteCoreEndpoint))
			throw new Error("Use local directory resolution on the local Core");
		const result = await this.core.call({
			op: "directory",
			value,
			fallback,
		});
		if (typeof result !== "string")
			throw new Error("Remote directory returned no path");
		return result;
	}
	async snapshot(_signal?: AbortSignal, _watched?: ReadonlySet<string>) {
		return terminalSnapshot(await this.core.localSnapshot());
	}
	async getAgent(target: string, signal?: AbortSignal): Promise<PaneInfo> {
		if (/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(target)) {
			try {
				return terminalPane(
					await this.core.request(
						"terminal.get",
						{ terminal: target },
						{ ...(signal ? { signal } : {}) },
					),
				);
			} catch (error) {
				if (
					!(
						error instanceof Error &&
						"kind" in error &&
						error.kind === "not_found"
					)
				)
					throw error;
			}
		}
		const snapshot = await this.snapshot(signal);
		const matches = snapshot.agents.filter((agent) => agent.name === target);
		if (matches.length > 1)
			throw new Error("Agent name is ambiguous; use its terminal address");
		const agent = matches[0];
		if (!agent)
			throw Object.assign(
				new Error(
					`No agent matches ${JSON.stringify(target)}; use the exact target returned by spawn/find`,
				),
				{ kind: "not_found" },
			);
		return terminalPane(
			await this.core.request(
				"terminal.get",
				{ terminal: agent.terminal_id },
				{ ...(signal ? { signal } : {}) },
			),
		);
	}
	async getLiveTerminal(
		target: string,
		signal?: AbortSignal,
	): Promise<PaneInfo | "closed"> {
		try {
			const terminal = await this.core.request(
				"terminal.get",
				{ terminal: target },
				{ ...(signal ? { signal } : {}) },
			);
			const pane = terminalPane(terminal);
			if (
				pane.terminal_id === target &&
				object(terminal)["state"] === "finished"
			)
				return "closed";
			return pane;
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
	async currentPane(signal?: AbortSignal): Promise<PaneInfo> {
		const terminal = process.env["HC_TERMINAL_ID"];
		if (!terminal || this.remote)
			throw new Error(
				"Cannot identify this terminal; start this session inside a local Core terminal",
			);
		return terminalPane(
			await this.core.request(
				"terminal.get",
				{ terminal },
				{ ...(signal ? { signal } : {}) },
			),
		);
	}
	async readTerminal(
		terminal: string,
		lines: number,
		signal?: AbortSignal,
	): Promise<{ text: string; truncated: boolean }> {
		const result = object(
			await this.core.request(
				"terminal.read",
				{ terminal, lines },
				{ ...(signal ? { signal } : {}) },
			),
		);
		if (
			typeof result["text"] !== "string" ||
			typeof result["complete"] !== "boolean"
		)
			throw new Error("Core returned no terminal text");
		return { text: result["text"], truncated: !result["complete"] };
	}
	async sendTerminalInput(
		terminal: string,
		input: TerminalInput,
		signal?: AbortSignal,
	): Promise<void> {
		if (input.kind === "key") {
			await this.core.request(
				"terminal.keys",
				{ terminal, keys: [input.key] },
				{ ...(signal ? { signal } : {}) },
			);
			return;
		}
		await this.core.request(
			"terminal.send",
			{ terminal, text: input.text },
			{ ...(signal ? { signal } : {}) },
		);
	}
	async focusTerminal(pane: PaneInfo): Promise<void> {
		if (this.core instanceof RemoteCoreEndpoint)
			throw Object.assign(
				new Error("Focus requires the destination's local Core"),
				{ code: "SHEPHERDR_DELIVERY_REJECTED" },
			);
		await focusCoreWindow(this.core, pane.terminal_id);
	}
	async closeTerminal(terminal: string): Promise<void> {
		await this.peer.closeTerminal(terminal);
	}
	startAgent(
		params: StartAgentParams,
		cwd: string,
		args: string[],
		signal?: AbortSignal,
		external?: ResolvedHarness,
	): Promise<StartedAgent> {
		if (external && this.remote)
			throw new UnstartedAgentLaunchError(
				"External workers require a local Core or Rex backend.",
			);
		return startCoreAgent(this, params, cwd, args, signal, external);
	}
	async probeProcess(
		target: string,
		signal?: AbortSignal,
	): Promise<ProcessProbe> {
		if (!target) return { status: "unknown" };
		let raw: unknown;
		try {
			raw = await this.core.request(
				"terminal.get",
				{ terminal: target },
				{ ...(signal ? { signal } : {}) },
			);
		} catch (error) {
			if (signal?.aborted) throw signal.reason;
			return error instanceof Error &&
				"kind" in error &&
				error.kind === "not_found"
				? { status: "exited" }
				: { status: "unknown", error };
		}
		let terminal: Record<string, unknown>;
		try {
			terminal = object(raw);
		} catch (error) {
			return { status: "unknown", error };
		}
		if (terminal["address"] !== target) return { status: "unknown" };
		const state = terminal["state"];
		if (state === "finished") return { status: "exited" };
		if (state !== "live") return { status: "unknown" };
		const pid = terminal["pid"];
		if (
			pid === null &&
			typeof terminal["reason"] === "string" &&
			CORE_ENDED_REASONS.has(terminal["reason"])
		)
			return { status: "exited" };
		if (!isPositiveSafeInt(pid)) return { status: "unknown" };
		const createdMs = terminal["created_ms"];
		return {
			status: "live",
			identity: isNonNegativeSafeInt(createdMs) ? { pid, createdMs } : { pid },
		};
	}
	hasRequiredProcessIdentity(identity: Partial<ProcessIdentity>): boolean {
		return (
			isPositiveSafeInt(identity.pid) &&
			isNonNegativeSafeInt(identity.createdMs)
		);
	}
	async sendMessage(agent: PaneInfo, message: PeerMessage) {
		if (this.core instanceof RemoteCoreEndpoint) {
			const result = object(
				await this.core.call(
					{
						op: "message",
						agent,
						message,
					},
					{ timeoutMs: message.text.trim() === "/quit" ? 0 : 36_000 },
				),
			);
			if (
				typeof result["command"] !== "boolean" ||
				(result["result"] !== undefined && typeof result["result"] !== "string")
			)
				throw new Error(
					"Remote delivery unconfirmed. Inspect the target before retrying",
				);
			return {
				command: result["command"],
				...(typeof result["result"] === "string"
					? { result: result["result"] }
					: {}),
				...(result["commands"] !== undefined
					? { commands: readPeerCommands(result["commands"]) }
					: {}),
			};
		}
		return sendPeerMessage(this.peer, agent, message);
	}
	async commands(agent: PaneInfo) {
		if (this.core instanceof RemoteCoreEndpoint)
			return readPeerCommands(
				await this.core.call({
					op: "commands",
					agent,
				}),
			);
		return sendPeerCommands(this.peer, agent);
	}
	async replyExtension(agent: PaneInfo, reply: ExtensionReply) {
		if (this.core instanceof RemoteCoreEndpoint) {
			const result = await this.core.call(
				{
					op: "reply",
					agent,
					reply,
				},
				{ timeoutMs: 60_000 },
			);
			if (typeof result !== "string")
				throw new Error(
					"Remote extension reply unconfirmed. Inspect the target before retrying",
				);
			return result;
		}
		return sendPeerExtensionReply(this.peer, agent, reply);
	}
	focus(agent: PaneInfo, request: FocusRequest): Promise<unknown> {
		if (this.core instanceof RemoteCoreEndpoint)
			return this.core.call(
				{
					op: "focus",
					agent,
					focus: request,
				},
				{ timeoutMs: 60_000 },
			);
		return sendPeerFocus(this.peer, agent, request);
	}
	async openFocusChannel(
		agent: PaneInfo,
		request: FocusRequest,
	): Promise<PeerChannel> {
		this.lifetime.signal.throwIfAborted();
		const channel =
			this.core instanceof RemoteCoreEndpoint
				? await openCoreFocusChannel(
						this.core.host,
						this.socketPath,
						this.core.machine,
						agent,
						request,
						{ signal: this.lifetime.signal },
					)
				: await openPeerChannel(this.peer, agent, request);
		if (this.lifetime.signal.aborted) {
			channel.close();
			this.lifetime.signal.throwIfAborted();
		}
		this.focusChannels.add(channel);
		channel.onClose(() => this.focusChannels.delete(channel));
		return channel;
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
		const subscription = await this.core.subscribe(
			{},
			(notification) => {
				if (
					notification.method === "snapshot" ||
					notification.method === "missed" ||
					(notification.method === "event" &&
						(exitOnly
							? EXIT_CORE_EVENTS.has(notification.event.type)
							: !IGNORED_CORE_EVENTS.has(notification.event.type)) &&
						notification.event.terminal &&
						watched.has(notification.event.terminal))
				)
					onChange();
			},
			{ ...(signal ? { signal } : {}) },
		);
		void subscription.closed.then((error) => {
			if (!closed && !signal?.aborted) onDisconnect(error);
		});
		return () => {
			closed = true;
			subscription.close();
		};
	}
}

class CoreRemoteReader implements AssistantReader {
	private readonly endpoint: RemoteCoreEndpoint;
	constructor(endpoint: RemoteCoreEndpoint) {
		this.endpoint = endpoint;
	}
	async view(path?: string): Promise<SessionView> {
		if (!path) return {};
		return object(
			await this.endpoint.call({ op: "view", path }),
		) as SessionView;
	}
	async latest(path?: string) {
		return (await this.view(path)).assistant;
	}
	watch(
		paths: string[],
		onChange: (path: string) => void,
		onError: (error: Error) => void,
		signal: AbortSignal,
	): Promise<() => void> {
		return this.endpoint.bridge.watch(paths, onChange, onError, signal);
	}
}
