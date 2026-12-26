// What the agents of an active swarm are told and given, and the `/swarm` command that starts one.

import {
	agentTool,
	checkValue,
	obj,
	opt,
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
	type Conversation,
	type ConversationId,
	GenerationTask,
	hook,
	LiveDoc,
	section,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { sessionBoardId } from "../board/board-engine.ts";
import { reader } from "../board/board-view.ts";
import { CommsSettingsKind } from "../contract.ts";
import { jsonResult } from "../result.ts";
import {
	type Agents,
	joinSwarm,
	startSwarmInTx,
	SwarmDoc,
} from "./swarm-store.ts";

const NEEDS_USER_TOOL = agentTool(CommsSettingsKind.name, "needs_user");

/** Added to the prompt only while a swarm runs. */
const SWARM_GUIDANCE = [
	"Swarm mode active",
	"board: Channel = part of the goal. Thread = one piece of work, first line = short title. Coordinator opens piece's thread before assigning it, closes it completed once verified. User sees progress as closed/total threads per channel",
	"Work, questions, reviews, results→thread of that piece. Starting swarm thread→goal-wide decisions only",
	"notify wakes idle members on any thread opened during swarm. Only when action required",
	"needs_user: Decisions or blockers only the user can settle. Agent-to-agent→board",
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

/** Puts a question in front of the user, or takes one back. Attach only while a swarm runs. */
export function createNeedsUserTool(
	boardId: () => string,
	agents: Agents,
	onChange: () => void,
): HarnessTool {
	return defineTool({
		name: NEEDS_USER_TOOL,
		description:
			"Ask user for a decision or unblock. title + why→ask. resolved=id→clear. {}→open items",
		parameters: NeedsUserParameters,
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		executionMode: "sequential",
		execute: async (input, api, context) => {
			if (checkValue(NeedsUserParameters, input) !== undefined)
				throw new Error("Invalid needs_user arguments");
			const open = await api.commit(async (tx) => {
				const swarm = (await tx.doc(SwarmDoc)).swarms[boardId()];
				if (!swarm?.active) throw new Error("No active swarm");
				await joinSwarm(tx, swarm, api.conversationId, agents);
				if (!swarm.members[`/${api.conversationId}`])
					throw new Error("Not a member of this swarm");
				let needs = [...(swarm.needs ?? [])];
				if (input.resolved !== undefined) {
					if (!needs.some((need) => need.id === input.resolved))
						throw new Error("No open item " + input.resolved);
					needs = needs.filter((need) => need.id !== input.resolved);
				}
				if (input.title !== undefined) {
					const last = Math.max(0, ...needs.map((need) => Number(need.id)));
					needs.push({
						id: String(last + 1),
						title: input.title,
						...(input.why ? { why: input.why } : {}),
					});
				}
				swarm.needs = needs.map((need) => ({ ...need }));
				return needs.map((need) => ({ ...need }));
			}, context);
			onChange();
			return jsonResult({ open });
		},
	});
}

/** Detects `/swarm` in the latest user entry and activates `SwarmDoc` automatically. */
export function createSwarmDetectHook(options: {
	sessionId: string;
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>;
	onActivated: () => void;
	now?: () => number;
}) {
	const boardId = sessionBoardId(options.sessionId);
	return hook(GenerationTask, {
		async beforeRequest(_request, api, context) {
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
			if (activated) options.onActivated();
		},
	});
}
