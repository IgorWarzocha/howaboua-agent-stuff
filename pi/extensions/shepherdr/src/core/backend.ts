import { hostname } from "node:os";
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
import {
	type StartAgentParams,
	type StartedAgent,
	UnstartedAgentLaunchError,
} from "../launch-contract.js";
import type {
	TerminalClient,
	TerminalIdentity,
	TerminalReadResult,
} from "../terminal-backend.js";
import type {
	ExtensionReply,
	FocusRequest,
	PaneInfo,
	PeerChannel,
	PeerCommand,
	PeerDelivery,
	PeerMessage,
	SessionSnapshot,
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

export class CoreConnection implements TerminalClient {
	private readonly peer = terminalPeer((method, params) =>
		this.core.request(method, params),
	);
	private readonly lifetime = new AbortController();
	private readonly focusChannels = new Set<PeerChannel>();
	private readonly socketPath: string;
	readonly operatorPrefix = "hc";
	readonly core: CoreClient | RemoteCoreEndpoint;
	readonly remote: CoreMachine | undefined;
	readonly reader: CoreRemoteReader | undefined;
	readonly admission: CoreAdmission;
	get isRemote(): boolean {
		return this.remote !== undefined;
	}
	get selfTerminalId(): string | undefined {
		return this.remote ? undefined : process.env["HC_TERMINAL_ID"];
	}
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
	}
	close(): void {
		this.lifetime.abort();
		this.admission.close();
		for (const channel of this.focusChannels) channel.close();
		this.focusChannels.clear();
		this.core.close();
	}
	async localIdentity(): Promise<TerminalIdentity> {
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
		const core = await this.localIdentity();
		return {
			host: this.remote ? core.name : hostname(),
			session: core.id,
		};
	}
	async getSnapshot(): Promise<SessionSnapshot> {
		return terminalSnapshot(await this.core.localSnapshot());
	}
	async getAgent(target: string): Promise<PaneInfo> {
		if (/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(target)) {
			try {
				return terminalPane(
					await this.core.request("terminal.get", { terminal: target }),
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
		const snapshot = await this.getSnapshot();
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
			await this.core.request("terminal.get", { terminal: agent.terminal_id }),
		);
	}
	async inspectTerminal(terminalId: string): Promise<PaneInfo | "closed"> {
		let terminal: unknown;
		try {
			terminal = await this.core.request("terminal.get", {
				terminal: terminalId,
			});
		} catch (error) {
			// Only this exact lookup proves closure; snapshot/read/transport failures do not.
			if (
				error instanceof Error &&
				"kind" in error &&
				error.kind === "not_found"
			)
				return "closed";
			throw error;
		}
		const current = terminalPane(terminal);
		if (
			current.terminal_id === terminalId &&
			object(terminal)["state"] === "finished"
		)
			return "closed";
		return current;
	}
	async getCurrentPane(): Promise<PaneInfo> {
		const terminal = this.selfTerminalId;
		if (!terminal)
			throw new Error(
				"Cannot identify this terminal; start this session inside a local Core terminal",
			);
		return terminalPane(await this.core.request("terminal.get", { terminal }));
	}
	async closeTerminal(terminalId: string): Promise<void> {
		await this.peer.closeTerminal(terminalId);
	}
	async readTerminal(
		terminalId: string,
		lines: number,
	): Promise<TerminalReadResult> {
		const result = object(
			await this.core.request("terminal.read", {
				terminal: terminalId,
				lines,
			}),
		);
		if (
			typeof result["text"] !== "string" ||
			typeof result["complete"] !== "boolean"
		)
			throw new Error("Core returned no terminal text");
		return { text: result["text"], truncated: !result["complete"] };
	}
	async startAgent(
		params: StartAgentParams,
		cwd: string,
		args: string[],
		signal?: AbortSignal,
	): Promise<StartedAgent> {
		let entered = false;
		try {
			return await this.admission.run(
				"launch",
				() => {
					entered = true;
					return startCoreAgent(this.core, params, cwd, args, signal);
				},
				signal,
			);
		} catch (error) {
			if (!entered) throw new UnstartedAgentLaunchError(error);
			throw error;
		}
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
	async sendMessage(
		agent: PaneInfo,
		message: PeerMessage,
	): Promise<PeerDelivery> {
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
	async commands(agent: PaneInfo): Promise<PeerCommand[]> {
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
	async peekTerminal(
		viewer: string | undefined,
		coordinator: string,
		destination: string,
		signal: AbortSignal,
	): Promise<void> {
		const app = async (...args: string[]) => {
			const result = object(
				await this.core.request(
					"machine.exec",
					{
						argv: ["herdr-app", ...args],
						timeout: 5,
						...(viewer === undefined ? {} : { on: viewer }),
					},
					{ timeoutMs: 7000, signal },
				),
			);
			if (result["code"] !== 0 || typeof result["stdout"] !== "string")
				throw new Error("Could not reach the selected Herdr window.");
			return object(
				JSON.parse(Buffer.from(result["stdout"], "base64").toString()),
			);
		};
		if ((await app("status"))["agent"] !== coordinator)
			throw new Error("Select the Herdr window showing this board.");
		await app("do", "terminal.peek", "--terminal", destination);
	}
	async focusWindow(target: string): Promise<void> {
		if (this.core instanceof RemoteCoreEndpoint)
			throw Object.assign(
				new Error("Focus requires the destination's local Core"),
				{
					code: "SHEPHERDR_DELIVERY_REJECTED",
				},
			);
		await focusCoreWindow(this.core, target);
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
		targets: ReadonlySet<string>,
		onChange: () => void,
		onDisconnect: (error?: Error) => void,
		signal?: AbortSignal,
	): Promise<() => void> {
		let closed = false;
		const subscription = await this.core.subscribe(
			{},
			(notification) => {
				if (
					notification.method === "snapshot" ||
					notification.method === "missed" ||
					(notification.method === "event" &&
						!IGNORED_CORE_EVENTS.has(notification.event.type) &&
						notification.event.terminal &&
						targets.has(notification.event.terminal))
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
