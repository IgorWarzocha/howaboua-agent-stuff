// The swarm's agents as they are now: Roam's own live agent rows, joined with what the Board says of them.

import { NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import type { SwarmPost, SwarmSnapshot } from "../contract.ts";

const READ = ["conversations", "subagents"] as const;

export type CrewState = "working" | "failed" | "idle" | "gone";

export type CrewMember = {
	readonly conversation: ConversationKey;
	readonly name: string;
	readonly lead: boolean;
	readonly state: CrewState;
	readonly run: ConversationInfo["run"] | undefined;
	readonly posts: number;
	readonly lastPost: SwarmPost | undefined;
	/** The thread it posted in last, or was first called to. */
	readonly thread: string | undefined;
};

function stateOf(row: ConversationInfo | undefined): CrewState {
	switch (row?.run.kind) {
		case undefined:
			return "gone";
		case "busy":
			return "working";
		case "failed":
			return "failed";
		case "idle":
			// Not reported yet: just spawned.
			return row?.lastActivityAt === NO_TIME ? "working" : "idle";
		case "stopped":
			return "idle";
	}
}

/** The lead first, then by who works, then by name. An agent is here from the moment it is spawned. */
export function useCrew(
	session: SessionId,
	swarm: SwarmSnapshot | null | undefined,
): readonly CrewMember[] {
	const hold = useSessionAgent(session, READ);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const conversations = data?.conversations.rows;
	const subagents = data?.subagents.rows;
	return useMemo(() => {
		if (!swarm) return [];
		const rows = new Map<ConversationKey, ConversationInfo>();
		for (const row of subagents ?? []) rows.set(row.conversation, row);
		const lead = conversations?.find((row) => row.conversation === swarm.lead);
		if (lead) rows.set(swarm.lead, lead);
		const names = new Map(
			swarm.members.map((member) => [member.conversation, member.name]),
		);
		if (swarm.swarm.active)
			for (const row of subagents ?? [])
				if (
					!names.has(row.conversation) &&
					(row.lastActivityAt === NO_TIME ||
						row.lastActivityAt >= swarm.swarm.startedAt)
				)
					names.set(row.conversation, row.name);

		const written = new Map<ConversationKey, SwarmPost[]>();
		const called = new Map<ConversationKey, string>();
		for (const post of swarm.posts) {
			if (post.by) {
				const own = written.get(post.by);
				if (own) own.push(post);
				else written.set(post.by, [post]);
			}
			for (const to of post.to)
				if (!called.has(to)) called.set(to, post.thread);
		}
		const rank = { working: 0, failed: 1, idle: 2, gone: 3 };
		return [...names]
			.map(([conversation, name]): CrewMember => {
				const row = rows.get(conversation);
				const own = written.get(conversation);
				const lastPost = own?.at(-1);
				return {
					conversation,
					name,
					lead: conversation === swarm.lead,
					state: stateOf(row),
					run: row?.run,
					posts: own?.length ?? 0,
					lastPost,
					thread: lastPost?.thread ?? called.get(conversation),
				};
			})
			.sort(
				(a, b) =>
					Number(b.lead) - Number(a.lead) ||
					rank[a.state] - rank[b.state] ||
					a.name.localeCompare(b.name),
			);
	}, [swarm, conversations, subagents]);
}
