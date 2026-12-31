// The session's swarm as it is stored: who leads it, who joined, which Board threads are its, what the user must settle.
// Progress is never stored: the pane reads it off the Board (`swarm-snapshot.ts`).

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	defineDoc,
	type EntryId,
	type Harness,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	BoardIndex,
	type BoardIndexValue,
	publishBoardPost,
	registerBoardMember,
} from "../board/board-engine.ts";
import type { reader } from "../board/board-view.ts";
import type { SwarmNeed } from "../contract.ts";

type SwarmMemberRecord = {
	conversationId: ConversationId;
	agentName: string;
	name: string;
};

export type SwarmRecord = {
	commandEntry?: EntryId;
	boardId: string;
	/** The thread the swarm started with: goal-wide talk, not a piece of work. */
	threadId: string;
	title: string;
	task: string;
	active: boolean;
	coordinatorConversationId: ConversationId;
	startedAt: number;
	endedAt?: number;
	members: Record<string, SwarmMemberRecord>;
	/** Absent in swarms started before agents could ask the user. */
	needs?: SwarmNeed[];
	/** Monotonic high-water mark so resolved need IDs are never reused. */
	nextNeedId?: number;
};

/** Session-scoped swarm store, one swarm per board. */
export const SwarmDoc = defineDoc<{ swarms: Record<string, SwarmRecord> }>({
	kind: "howaboua.comms.swarm",
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	initial: () => ({ swarms: {} }),
});

export type Agents = ReadonlyMap<string, ConversationId>;

/** The board's threads that belong to `swarm`: its own, and every one opened while it ran. */
export function swarmThreadIds(
	swarm: SwarmRecord,
	index: BoardIndexValue,
): Set<string> {
	const from = new Date(swarm.startedAt).toISOString();
	const until =
		swarm.endedAt === undefined
			? undefined
			: new Date(swarm.endedAt).toISOString();
	const ids = new Set([swarm.threadId]);
	for (const post of index.posts)
		if (
			post.message_id === post.thread_id &&
			post.created_at >= from &&
			(until === undefined || post.created_at <= until)
		)
			ids.add(post.thread_id);
	return ids;
}

async function activeSwarmOfThread(tx: Tx, boardId: string, threadId: string) {
	const swarm = (await tx.doc(SwarmDoc)).swarms[boardId];
	if (!swarm?.active) return undefined;
	const index = await tx.doc(BoardIndex, boardId, null);
	return swarmThreadIds(swarm, index).has(threadId) ? swarm : undefined;
}

/** Who leads the active swarm that `threadId` belongs to. */
export async function swarmCoordinator(
	tx: Tx,
	boardId: string,
	threadId: string,
): Promise<ConversationId | undefined> {
	return (await activeSwarmOfThread(tx, boardId, threadId))
		?.coordinatorConversationId;
}

/** Starts (or replaces) the active swarm on a session board inside `tx`. */
export async function startSwarmInTx(
	tx: Tx,
	input: {
		boardId: string;
		person: ReturnType<typeof reader>;
		conversationId: ConversationId;
		title: string;
		task: string;
		now?: () => number;
	},
): Promise<SwarmRecord> {
	const clock = input.now ?? Date.now;
	const at = clock();
	const agentName = `/${input.conversationId}`;
	await registerBoardMember(tx, input.conversationId, agentName);
	const published = await publishBoardPost(tx, {
		boardId: input.boardId,
		rootConversationId: input.conversationId,
		channel: "swarm",
		...input.person,
		coordinator: agentName,
		text: input.task.trim() || input.title.trim() || "Swarm started.",
		now: clock,
	});
	const store = await tx.doc(SwarmDoc);
	store.swarms[input.boardId] = {
		boardId: input.boardId,
		threadId: published.threadId.toLowerCase(),
		title: input.title.trim() || "Swarm",
		task: input.task,
		active: true,
		coordinatorConversationId: input.conversationId,
		startedAt: at,
		members: {
			[agentName]: {
				conversationId: input.conversationId,
				agentName,
				name: "lead",
			},
		},
		needs: [],
		nextNeedId: 0,
	};
	return store.swarms[input.boardId]!;
}

/** Allocates a strictly monotonic need ID for `swarm`, preserving compatibility with older docs. */
export function allocateNeedId(swarm: SwarmRecord): string {
	const highest = Math.max(
		swarm.nextNeedId ?? 0,
		...(swarm.needs ?? []).map((need) => {
			const parsed = Number(need.id);
			return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
		}),
	);
	const next = highest + 1;
	swarm.nextNeedId = next;
	return String(next);
}

/** Stops the active swarm for `boardId` and returns open Inbox request IDs to withdraw. */
export async function stopSwarmInTx(
	tx: Tx,
	boardId: string,
	now: () => number = Date.now,
): Promise<{ stopped: boolean; openRequests: string[] }> {
	const swarm = (await tx.doc(SwarmDoc)).swarms[boardId];
	if (!swarm?.active) return { stopped: false, openRequests: [] };
	const openRequests = (swarm.needs ?? [])
		.map((need) => need.request)
		.filter((request): request is string => Boolean(request));
	swarm.active = false;
	swarm.endedAt = now();
	swarm.needs = [];
	return { stopped: true, openRequests };
}

/** Adds `id` to the swarm when it is one of the session's named agents. */
export async function joinSwarm(
	tx: Tx,
	swarm: SwarmRecord,
	id: ConversationId,
	agents: Agents,
): Promise<boolean> {
	const agentName = `/${id}`;
	const name = [...agents].find(([, agent]) => agent === id)?.[0];
	if (!name || name === "main" || swarm.members[agentName]) return false;
	await registerBoardMember(tx, id, agentName);
	swarm.members[agentName] = { conversationId: id, agentName, name };
	return true;
}

/** Writing in a swarm thread or being called there joins. A Board subscription alone never grants wake access. */
export async function swarmParticipants(
	tx: Tx,
	boardId: string,
	threadId: string,
	agents: Agents,
	joining: readonly ConversationId[] = [],
): Promise<Set<ConversationId>> {
	const swarm = await activeSwarmOfThread(tx, boardId, threadId);
	if (!swarm) return new Set();
	for (const id of joining) await joinSwarm(tx, swarm, id, agents);
	const active = new Set(agents.values());
	// A top-level branch can lead a swarm from its pane without being main.
	// An archived subagent is task-owned and must not regain wake access.
	if (agents.has("main") && !active.has(swarm.coordinatorConversationId)) {
		const coordinator = await tx.conversation(swarm.coordinatorConversationId);
		if (coordinator && !coordinator.owner) active.add(coordinator.id);
	}
	return new Set(
		Object.values(swarm.members)
			.map((member) => member.conversationId)
			.filter((id) => active.has(id)),
	);
}

/** Checks whether any swarm in the session is currently active. */
export async function hasActiveSwarm(
	harness: Harness,
	context: Context,
): Promise<boolean> {
	return harness.commit(async (tx) => {
		const store = await tx.doc(SwarmDoc);
		return Object.values(store.swarms).some((s) => s.active);
	}, context);
}
