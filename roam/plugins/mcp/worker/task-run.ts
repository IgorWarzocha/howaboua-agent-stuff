// A tool call that keeps running after its turn. It lives with the conversation: it is looked at until it ends,
// asks the person what the server asks, and then hands its result over, over any restart in between.
import { type JsonObject, type RequestId } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineTask,
	raiseAsAgents,
	RequestSettled,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import type { McpTask } from "../contract.ts";
import { AppShown } from "../entries.ts";
import { mcpPlugin } from "../plugin.ts";
import { QuestionRequest } from "../requests.ts";
import { errorMessage } from "../shared/protocol.ts";
import { answered, type Asking, asking } from "./questions.ts";
import { shownApp } from "./app-entry.ts";
import { RunningTasks, TaskResult } from "./running-tasks.ts";
import { type ServerRef, withServer } from "./servers.ts";
import { endOf, endContent } from "./task-end.ts";

const MIN_WAIT_MS = 2_000;
const RETRY_MS = 15_000;
/** How long a server may stay out of reach before its task counts as lost. */
const LOST_MS = 24 * 60 * 60_000;

export type TaskInput = {
	readonly id: string;
	readonly server: ServerRef;
	readonly part: string;
	readonly tool: string;
	readonly title: string;
	readonly app: string;
	readonly args: JsonObject;
	readonly taskId: string;
	readonly conversationId: ConversationId;
	readonly callId: string;
};

type State = {
	readonly phase: "look";
	/** When the server was last reached. */
	readonly reachedAt: number;
	readonly asking?: Asking;
	/** Questions already answered: the server may show them a little longer. */
	readonly done: readonly string[];
};

export const TaskRun = defineTask<TaskInput, State, null>({
	name: mcpPlugin.id("task-run"),
	version: 1,
	initial: () => ({ phase: "look", reachedAt: 0, done: [] }),
	phases: {
		look: async ({ input, state }, runtime, context) => {
			const { id, part, server, taskId, tool } = input;
			const { checkpoint } = state;
			const now = runtime.now();
			const sleep = (
				next: Omit<State, "phase">,
				wake: { until?: number; request?: RequestId },
				seen?: McpTask,
			) =>
				runtime.commit(async (tx) => {
					const { tasks } = await tx.doc(RunningTasks);
					const own = tasks.find((task) => task.id === id);
					if (own && seen) {
						own.status = seen.status;
						if (seen.statusMessage === undefined) delete own.statusMessage;
						else own.statusMessage = seen.statusMessage;
					}
					return {
						status: "sleeping",
						checkpoint: { phase: "look", ...next },
						...(wake.until === undefined ? {} : { until: wake.until }),
						...(wake.request
							? { signals: [RequestSettled.key(wake.request)] }
							: {}),
					};
				}, context);

			let current = checkpoint.asking;
			const question = (state: Asking) => ({
				server: part,
				tool,
				params: state.open[0]?.params ?? {},
			});
			if (current?.request) {
				const settled = await runtime.readSignal(
					RequestSettled,
					current.request,
					context,
				);
				if (settled?.kind === "value")
					current = answered(current, question(current), settled.value);
			}

			let task: McpTask;
			try {
				if (current && current.open.length === 0) {
					const { answers } = current;
					await withServer(server, context, (use) =>
						use.updateTask({ taskId, inputResponses: answers }, context),
					);
					return sleep(
						{
							reachedAt: now,
							done: [...checkpoint.done, ...Object.keys(answers)],
						},
						{ until: now + MIN_WAIT_MS },
					);
				}
				task = await withServer(server, context, (use) =>
					use.getTask({ taskId }, context),
				);
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				const reachedAt = checkpoint.reachedAt || now;
				if (now - reachedAt < LOST_MS)
					return sleep(
						{
							...checkpoint,
							reachedAt,
							...(current ? { asking: current } : {}),
						},
						{ until: now + RETRY_MS },
					);
				task = {
					taskId,
					status: "failed",
					error: errorMessage(error),
					pollIntervalMs: 0,
					inputRequests: {},
				};
			}

			let end = endOf(task);
			if (!end && task.status === "input_required") {
				try {
					const open = Object.entries(task.inputRequests).filter(
						([key]) => !checkpoint.done.includes(key),
					);
					if (!current && open.length > 0)
						current = asking(Object.fromEntries(open));
					if (current && current.open.length > 0 && !current.request) {
						const { request } = await raiseAsAgents(
							QuestionRequest,
							{ input: question(current), why: "" },
							withRequestInvocation(
								{
									conversationId: input.conversationId,
									callId: input.callId,
									taskId: runtime.taskId,
								},
								context,
							),
						);
						current = { ...current, request };
					}
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					await withServer(server, context, (use) =>
						use.cancelTask({ taskId }, context),
					).catch(() => undefined);
					end = { kind: "failed", message: errorMessage(error) };
				}
			}
			if (!end) {
				const poll = Math.max(MIN_WAIT_MS, task.pollIntervalMs);
				return sleep(
					{
						reachedAt: now,
						done: checkpoint.done,
						...(current ? { asking: current } : {}),
					},
					// An open question waits for the person, with a look now and then whether it still matters.
					current?.request
						? { until: now + 60_000, request: current.request }
						: { until: now + poll },
					task,
				);
			}
			const content = await endContent(input, end);
			const target = await runtime.conversation(input.conversationId, context);
			return runtime.commit(async (tx) => {
				const doc = await tx.doc(RunningTasks);
				const at = doc.tasks.findIndex((running) => running.id === id);
				const waiting = doc.tasks[at]?.waiting ?? [];
				if (at >= 0) doc.tasks.splice(at, 1);
				// Start every signal read before the first task or entry write.
				const deliveries = await Promise.all(
					waiting.map((caller) =>
						tx.signal(caller, TaskResult, id, [...content]),
					),
				);
				if (end.kind === "completed" && input.app)
					await tx.appendEntry(AppShown, input.conversationId, {
						data: shownApp(input, end.result),
					});
				if (
					!deliveries.some(
						(result) => result === "delivered" || result === "duplicate",
					)
				) {
					const draft = inputDraft(
						{ kind: "plugin", plugin: mcpPlugin.name, name: part },
						content[0].text,
						[],
					);
					await target?.admit(tx, {
						...draft,
						content: [...draft.content, ...content.slice(1)],
						whenBusy: "steer",
						requestId: "mcp-task:" + id,
					});
				}
				return {
					status: "terminal",
					outcome: { status: "completed", result: null },
				};
			}, context);
		},
	},
	abort: async ({ input }, runtime, context) => {
		await withServer(input.server, context, (use) =>
			use.cancelTask({ taskId: input.taskId }, context),
		).catch(() => undefined);
		return runtime.commit(async (tx) => {
			const doc = await tx.doc(RunningTasks);
			doc.tasks = doc.tasks.filter((task) => task.id !== input.id);
			return { status: "terminal", outcome: { status: "aborted" } };
		}, context);
	},
});
