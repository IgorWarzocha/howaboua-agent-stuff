// What the Swarm pane shows, read off the Board: a channel is one part of the goal, a thread one piece of work in it,
// a closed thread a finished piece. Who runs right now comes from Roam's own agent rows, in the page.

import type { Context } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Harness } from "@earendil-works/pi-roam/v1/worker";
import {
	BoardIndex,
	PostText,
	textKey,
	ThreadStates,
} from "../board/board-engine.ts";
import type { SwarmSnapshot } from "../contract.ts";
import type { BoardReads } from "../board/board-reads.ts";
import { addressedAgents, postReferences } from "./addressed.ts";
import { SwarmDoc, swarmThreadIds } from "./swarm-store.ts";

const TITLE_CHARS = 120;

/** The swarm on `boardId`, with the posts after `after`: posts never change, so the page keeps those it has. */
export async function readSwarmSnapshot(
	harness: Harness,
	boardId: string,
	after: number,
	context: Context,
	reads: BoardReads,
): Promise<SwarmSnapshot | null> {
	return harness.commit(async (tx) => {
		const swarm = (await tx.doc(SwarmDoc)).swarms[boardId];
		if (!swarm) return null;
		const index = await tx.doc(BoardIndex, boardId, {
			channels: [],
			posts: [],
			subscriptions: [],
		});
		const statuses = (await tx.doc(ThreadStates, boardId, null)).threads;
		const textOf = async (id: string) =>
			(await tx.doc(PostText, textKey(boardId, id), null)).text;
		const members = Object.values(swarm.members);
		const byPath = new Map(members.map((member) => [member.agentName, member]));
		const ids = swarmThreadIds(swarm, index);
		const all = index.posts.filter((post) => ids.has(post.thread_id));
		const references = postReferences(all);

		const threads: SwarmSnapshot["threads"] = [];
		const posts: SwarmSnapshot["posts"] = [];
		for (const post of all) {
			const root = post.message_id === post.thread_id;
			if (!root && post.seq <= after) continue;
			const text = root
				? await reads.text(tx, boardId, post.message_id)
				: await textOf(post.message_id);
			if (root)
				threads.push({
					id: post.thread_id,
					channel: post.channel_name,
					title: titleOf(text),
					status: statuses[post.thread_id]?.status ?? "open",
				});
			if (post.seq <= after) continue;
			const member = byPath.get(post.author);
			posts.push({
				seq: post.seq,
				thread: post.thread_id,
				author: member?.name ?? post.personName ?? post.author,
				...(member ? { by: conversationKey(member.conversationId) } : {}),
				to: addressedAgents(post, text, members, references).map((path) =>
					conversationKey(byPath.get(path)!.conversationId),
				),
				createdAt: post.created_at,
				text,
			});
		}
		return {
			swarm: {
				threadId: swarm.threadId,
				title: swarm.title,
				task: swarm.task,
				active: swarm.active,
				startedAt: swarm.startedAt,
			},
			lead: conversationKey(swarm.coordinatorConversationId),
			members: members.map((member) => ({
				conversation: conversationKey(member.conversationId),
				name: member.name,
			})),
			needs: (swarm.needs ?? []).map((need) => ({ ...need })),
			threads,
			posts,
		};
	}, context);
}

/** A thread's name: its first line, without Markdown marks. */
function titleOf(text: string): string {
	const line = text.split("\n").find((candidate) => candidate.trim()) ?? "";
	const plain = line.replace(/^[\s#>*-]+/, "").replace(/[*`]+/g, "");
	return plain.length > TITLE_CHARS
		? plain.slice(0, TITLE_CHARS - 1) + "…"
		: plain;
}
