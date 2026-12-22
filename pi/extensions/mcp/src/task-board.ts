// Tool calls that outlive their turn. A short one still answers its call; a long one goes on here, and its
// result comes as a message.
import type { CallToolResult, LlmContent } from "@earendil-works/pi-mcp";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resultContent } from "./content.ts";
import { notifyAgent } from "./notices.ts";
import type { McpConnection } from "./shared/connection.ts";
import { errorMessage, isObject, pause } from "./shared/protocol.ts";
import {
	cancelTask,
	followTask,
	getTask,
	type Task,
	type TaskEnd,
} from "./shared/tasks.ts";
import { taskEnded, taskLine, taskStarted } from "./shared/tool-copy.ts";

const ENTRY = "mcp-task";
/** How long a call waits for its task before it leaves it running. */
const GRACE_MS = 10_000;

interface TaskEntry {
	readonly id: string;
	readonly server: string;
	readonly tool: string;
	readonly taskId: string;
	readonly ended?: true;
}

interface RunningTask extends TaskEntry {
	task: Task | undefined;
	connection: McpConnection | undefined;
	readonly end: PromiseWithResolvers<TaskEnd>;
	/** Calls that wait for the result: it goes to them instead of a message. */
	waiting: number;
}

function readEntry(data: unknown): TaskEntry | undefined {
	if (!isObject(data)) return undefined;
	const { ended, id, server, taskId, tool } = data;
	return typeof id === "string" &&
		typeof server === "string" &&
		typeof tool === "string" &&
		typeof taskId === "string"
		? { id, server, tool, taskId, ...(ended === true ? { ended } : {}) }
		: undefined;
}

export class TaskBoard {
	readonly #pi: ExtensionAPI;
	readonly #tasks = new Map<string, RunningTask>();
	readonly #onChange: () => void;
	#stop = new AbortController();
	#count = 0;

	constructor(pi: ExtensionAPI, onChange: () => void) {
		this.#pi = pi;
		this.#onChange = onChange;
	}

	get size(): number {
		return this.#tasks.size;
	}

	/** Takes up the tasks this session left running. They go on once their server connects. */
	restore(ctx: ExtensionContext): void {
		this.stop();
		this.#stop = new AbortController();
		const open = new Map<string, TaskEntry>();
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom" || entry.customType !== ENTRY) continue;
			const task = readEntry(entry.data);
			if (!task) continue;
			this.#count = Math.max(this.#count, Number(task.id.slice(1)) || 0);
			if (task.ended) open.delete(task.id);
			else open.set(task.id, task);
		}
		for (const entry of open.values()) this.#add(entry, undefined);
		this.#onChange();
	}

	stop(): void {
		this.#stop.abort();
		this.#tasks.clear();
	}

	/** A server is back: its tasks are followed again. */
	attach(connection: McpConnection): void {
		for (const running of this.#tasks.values())
			if (running.server === connection.server && !running.connection)
				void this.#follow(running, connection);
	}

	/** Answers a tool call that became a task: with its result, or with where it will come from. */
	async start(
		connection: McpConnection,
		tool: string,
		task: Task,
		signal: AbortSignal,
		onUpdate: (task: Task) => void,
	): Promise<CallToolResult> {
		const running = this.#add(
			{
				id: `t${++this.#count}`,
				server: connection.server,
				tool,
				taskId: task.taskId,
			},
			task,
		);
		running.waiting++;
		void this.#follow(running, connection, onUpdate);
		const waited = new AbortController();
		const end = await Promise.race([
			running.end.promise,
			pause(GRACE_MS, AbortSignal.any([signal, waited.signal])),
		]);
		waited.abort();
		running.waiting--;
		if (signal.aborted && !end) {
			this.#forget(running);
			await cancelTask(connection, task.taskId).catch(() => undefined);
			signal.throwIfAborted();
		}
		if (end) return settledResult(running, end);
		const { id, server, taskId } = running;
		this.#pi.appendEntry<TaskEntry>(ENTRY, { id, server, tool, taskId });
		return {
			content: [{ type: "text", text: taskStarted(id, running.task ?? task) }],
		};
	}

	status(): string {
		if (this.#tasks.size === 0) return "No tasks running.";
		return [...this.#tasks.values()]
			.map(({ id, server, task, tool }) =>
				task
					? taskLine(id, `${server}/${tool}`, task)
					: `${id} ${server}/${tool}: waiting for the server to connect`,
			)
			.join("\n");
	}

	async wait(
		id: string,
		signal: AbortSignal | undefined,
	): Promise<LlmContent[]> {
		const running = this.#find(id);
		running.waiting++;
		const aborted = Promise.withResolvers<never>();
		const abort = () => aborted.reject(new Error("Stopped waiting"));
		signal?.addEventListener("abort", abort, { once: true });
		try {
			signal?.throwIfAborted();
			const end = await Promise.race([running.end.promise, aborted.promise]);
			return await endContent(running, end);
		} finally {
			running.waiting--;
			signal?.removeEventListener("abort", abort);
		}
	}

	async cancel(id: string): Promise<string> {
		const running = this.#find(id);
		if (!running.connection)
			throw new Error(`${running.server} isn't connected`);
		await cancelTask(running.connection, running.taskId);
		return `Asked ${running.server} to stop ${id}. It may still finish.`;
	}

	list(): readonly {
		readonly id: string;
		readonly server: string;
		readonly tool: string;
	}[] {
		return [...this.#tasks.values()];
	}

	#find(id: string): RunningTask {
		const running = this.#tasks.get(id);
		if (!running) throw new Error(`No running task ${id}`);
		return running;
	}

	#add(entry: TaskEntry, task: Task | undefined): RunningTask {
		const running: RunningTask = {
			...entry,
			task,
			connection: undefined,
			end: Promise.withResolvers<TaskEnd>(),
			waiting: 0,
		};
		this.#tasks.set(entry.id, running);
		this.#onChange();
		return running;
	}

	#forget(running: RunningTask): void {
		this.#tasks.delete(running.id);
		this.#onChange();
	}

	async #follow(
		running: RunningTask,
		connection: McpConnection,
		onUpdate?: (task: Task) => void,
	): Promise<void> {
		running.connection = connection;
		const { signal } = this.#stop;
		let end: TaskEnd;
		try {
			running.task ??= await getTask(connection, running.taskId, signal);
			end = await followTask(connection, running.task, {
				signal,
				callId: running.id,
				onUpdate: (task) => {
					running.task = task;
					onUpdate?.(task);
				},
			});
		} catch (error) {
			if (signal.aborted) return;
			running.connection = undefined;
			// The server went. The task is taken up again when it is back.
			if (connection.closed.aborted) return;
			end = { kind: "failed", message: errorMessage(error) };
		}
		if (signal.aborted || !this.#tasks.has(running.id)) return;
		this.#forget(running);
		const { id, server, taskId, tool, waiting } = running;
		running.end.resolve(end);
		this.#pi.appendEntry<TaskEntry>(ENTRY, {
			id,
			server,
			tool,
			taskId,
			ended: true,
		});
		if (waiting === 0) notifyAgent(this.#pi, await endContent(running, end));
	}
}

async function endContent(
	{ id, server, tool }: TaskEntry,
	end: TaskEnd,
): Promise<LlmContent[]> {
	return [
		{ type: "text", text: taskEnded(id, `${server}/${tool}`, end) },
		...(end.kind === "completed"
			? await resultContent(server, end.result)
			: []),
	];
}

function settledResult(running: TaskEntry, end: TaskEnd): CallToolResult {
	if (end.kind === "completed") return end.result;
	return {
		content: [
			{
				type: "text",
				text: taskEnded(running.id, `${running.server}/${running.tool}`, end),
			},
		],
		isError: true,
	};
}
