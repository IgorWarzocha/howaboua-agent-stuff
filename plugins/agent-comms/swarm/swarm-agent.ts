// What the agents of an active swarm are told and given, and the `/swarm` command that starts one.

import {
	agentTool,
	checkValue,
	obj,
	opt,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	str,
	unknown,
	type Context,
} from "@earendil-works/pi-roam/v1";
import {
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	type Conversation,
	type ConversationId,
	GenerationTask,
	hook,
	LiveDoc,
	raiseAsAgents,
	section,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { sessionBoardId } from "../board/board-engine.ts";
import { reader } from "../board/board-view.ts";
import { CommsSettingsKind, SwarmNeedRequest } from "../contract.ts";
import { jsonResult } from "../result.ts";
import {
	type Agents,
	allocateNeedId,
	joinSwarm,
	startSwarmInTx,
	SwarmDoc,
} from "./swarm-store.ts";

const NEEDS_USER_TOOL = agentTool(CommsSettingsKind.name, "needs_user");

/** Added to the prompt only while a swarm runs. */
const SWARM_GUIDANCE = [
	"Swarm mode active",
	"board: Channel = part of the goal. Thread = one piece of work, first line = short title. Coordinator opens piece's thread before assigning it, closes it completed once verified. User sees progress as closed/total threads per channel",
	"Work, questions, reviews, results→assigned thread. Direct messages→hand off thread ID or request urgent action. Starting swarm thread→goal-wide decisions only",
	"notify wakes idle members on any thread opened during swarm. Only when action required",
	"needs_user: Decisions or blockers only the user can settle.",
].join("\n\n");

/** The swarm's prompt section. Attach only while a swarm runs. */
export function createSwarmSection() {
	return section("swarm", () => SWARM_GUIDANCE);
}

const NeedsUserParameters = obj({
	title: opt(str({ min: 1, max: 200 })),
	why: opt(str({ max: 600 })),
	resolved: opt(str({ min: 1, max: 40 })),
});

/** Puts a question in front of the user in Inbox and the Swarm pane, or takes one back. Attach only while a swarm runs. */
export function createNeedsUserTool(
	boardId: () => string,
	sessionId: () => SessionId | undefined,
	agents: Agents,
	onChange: () => void,
): HarnessTool {
	return defineTool({
		name: NEEDS_USER_TOOL,
		description:
			"Ask user in Inbox for a decision or unblock. title + optional why→ask. resolved=open[].id→clear. {}→open items",
		parameters: NeedsUserParameters,
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		executionMode: "sequential",
		execute: async (input, api, context) => {
			if (checkValue(NeedsUserParameters, input) !== undefined)
				throw new Error("Invalid needs_user arguments");
			const { open, created, removedRequest } = await api.commit(async (tx) => {
				const swarm = (await tx.doc(SwarmDoc)).swarms[boardId()];
				if (!swarm?.active) throw new Error("No active swarm");
				await joinSwarm(tx, swarm, api.conversationId, agents);
				if (!swarm.members[`/${api.conversationId}`])
					throw new Error("Not a member of this swarm");
				let needs = [...(swarm.needs ?? [])];
				let removedReq: string | undefined;
				if (input.resolved !== undefined) {
					const target = needs.find((need) => need.id === input.resolved);
					if (!target) throw new Error("No open item " + input.resolved);
					removedReq = target.request;
					needs = needs.filter((need) => need.id !== input.resolved);
				}
				let added: { id: string; title: string; why?: string } | undefined;
				if (input.title !== undefined) {
					added = {
						id: allocateNeedId(swarm),
						title: input.title,
						...(input.why ? { why: input.why } : {}),
					};
					needs.push(added);
				}
				swarm.needs = needs.map((need) => ({ ...need }));
				return {
					open: needs.map((need) => ({ ...need })),
					created: added,
					removedRequest: removedReq,
				};
			}, context);
			if (removedRequest) {
				try {
					await chord(async (ctx) => {
						const worker = ctx.principal;
						if (worker?.kind !== "worker") return;
						const writes = await ctx.get(SessionRequestWrites, {
							session: worker.session,
						});
						await writes.withdraw(
							{ request: removedRequest as RequestId },
							ctx,
						);
					}, context);
				} catch (error) {
					if (context.abortSignal?.aborted) throw error;
				}
			}
			let request: string | undefined;
			if (created) {
				const session = sessionId();
				if (session) {
					try {
						const receipt = await raiseAsAgents(
							SwarmNeedRequest,
							{
								input: {
									session,
									needId: created.id,
									title: created.title,
									...(created.why ? { why: created.why } : {}),
								},
								why: created.why || created.title,
							},
							context,
						);
						request = receipt.request;
						await api.commit(async (tx) => {
							const swarm = (await tx.doc(SwarmDoc)).swarms[boardId()];
							const item = swarm?.needs?.find((need) => need.id === created.id);
							if (item) item.request = receipt.request;
						}, context);
					} catch (error) {
						await api
							.commit(async (tx) => {
								const swarm = (await tx.doc(SwarmDoc)).swarms[boardId()];
								if (swarm?.needs)
									swarm.needs = swarm.needs.filter(
										(need) => need.id !== created.id,
									);
							}, context)
							.catch(() => {});
						throw error;
					}
				}
			}
			onChange();
			return jsonResult({ open, ...(request ? { request } : {}) });
		},
	});
}

/** Detects `/swarm` in the latest user entry and activates `SwarmDoc` automatically. */
export function createSwarmDetectHook(options: {
	sessionId: string;
	swarmStartBlocker: (id: ConversationId) => string | undefined;
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>;
	onActivated: () => void;
	now?: () => number;
}) {
	const boardId = sessionBoardId(options.sessionId);
	return hook(GenerationTask, {
		async beforeRequest(request, api, context) {
			const conv = await options.getConversation(api.conversationId, context);
			if (!conv) return;
			const activated = await conv.commit(async (tx) => {
				const first = (await tx.doc(LiveDoc, api.conversationId)).run?.first;
				if (first === undefined) return false;
				const user = await tx.entry(first);
				const author = inputAuthor(user);
				if (user?.kind !== INPUT_ENTRY || author?.kind !== "person")
					return false;
				const message = user.model?.find((item) => item.role === "user");
				if (!message || typeof message.content === "string") return false;
				const text = saidParts(message.content, user)
					.map((part) => (part.type === "text" ? part.text : ""))
					.join("\n");
				const match = /^\s*\/swarm(?:\s+([\s\S]*))?$/.exec(text);
				if (!match) return false;
				const blocker = options.swarmStartBlocker(api.conversationId);
				if (blocker) return blocker;
				const store = await tx.doc(SwarmDoc);
				const previous = store.swarms[boardId];
				if (previous?.active || previous?.commandEntry === first) return false;
				const task = match[1]?.trim() || "Swarm session";
				const title = task.length > 60 ? `${task.slice(0, 57)}…` : task;
				const swarm = await startSwarmInTx(tx, {
					boardId,
					person: reader(author),
					conversationId: api.conversationId,
					title,
					task,
					...(options.now ? { now: options.now } : {}),
				});
				swarm.commandEntry = first;
				return true;
			}, context);
			if (typeof activated === "string")
				return {
					messages: [
						...request.messages,
						{
							role: "system" as const,
							content: "/swarm not started. Tell the user: " + activated,
							timestamp: api.now(),
						},
					],
				};
			if (activated) options.onActivated();
		},
	});
}
