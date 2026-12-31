import { existsSync } from "node:fs";
import type { SQLInputValue } from "node:sqlite";
import { agentPath, MUTATIONS, type PiBoardParams } from "./contract.ts";
import { checkMutationBudget, emptyBoardResult } from "./response.ts";
import { SESSION_REF } from "./session-inbox.ts";
import { BoardStore, validateMutation } from "./store.ts";

/** The loaded Pi owner verifies these fields before crossing this boundary. */
export interface PiBoardBinding {
	boardId: string;
	rootSessionId: string;
	ownerFolder: string;
	sessionId: string;
	agentName: string;
	legacyAgentName?: string;
	databasePath: string;
}

const MAX_INLINE_IN = 200;

export function readPiSubscribedUpdates(
	caller: PiBoardBinding,
	seen: string[],
	aliases: [string, string][] = [],
) {
	if (!existsSync(caller.databasePath)) return [];
	const store = new BoardStore(caller.databasePath, false, aliases);
	try {
		const identities = store.agentIdentities(caller.agentName);
		const idPlaceholders = identities.map(() => "?").join(",");
		const subRows = store.db
			.prepare(
				`SELECT target,agent,enabled FROM subscriptions WHERE board_id=? AND agent IN (${idPlaceholders})`,
			)
			.all(caller.boardId, ...identities) as {
			target: string;
			agent: string;
			enabled: number;
		}[];
		const canonicalState = new Map<string, boolean>();
		for (const row of subRows) {
			if (row.agent === caller.agentName)
				canonicalState.set(row.target, row.enabled === 1);
		}
		const channels = new Set<string>();
		const threads = new Set<string>();
		for (const row of subRows) {
			const enabled =
				canonicalState.get(row.target) ??
				(row.agent !== caller.agentName && row.enabled === 1);
			if (!enabled) continue;
			if (row.target.startsWith("channel:")) channels.add(row.target.slice(8));
			else if (row.target.startsWith("thread:"))
				threads.add(row.target.slice(7));
		}
		const nativeDirects = store.piDelivery.hasDelivery;
		if (!channels.size && !threads.size && !nativeDirects) return [];

		const authorClause =
			identities.length === 1
				? "p.author<>?"
				: `p.author NOT IN (${idPlaceholders})`;
		const branches: string[] = [];
		const args: SQLInputValue[] = [];

		if (channels.size > 0) {
			const list = [...channels];
			if (list.length <= MAX_INLINE_IN) {
				branches.push(
					`SELECT p.seq,p.id AS message_id,p.root AS thread_id,0 AS direct FROM posts p
					WHERE p.board_id=? AND p.id=p.root AND p.channel IN (${list.map(() => "?").join(",")}) AND ${authorClause}`,
				);
				args.push(caller.boardId, ...list, ...identities);
			} else {
				branches.push(
					`SELECT p.seq,p.id AS message_id,p.root AS thread_id,0 AS direct FROM posts p
					WHERE p.board_id=? AND p.id=p.root AND p.channel IN (SELECT value FROM json_each(?)) AND ${authorClause}`,
				);
				args.push(caller.boardId, JSON.stringify(list), ...identities);
			}
		}
		if (threads.size > 0) {
			const list = [...threads];
			if (list.length <= MAX_INLINE_IN) {
				branches.push(
					`SELECT p.seq,p.id AS message_id,p.root AS thread_id,0 AS direct FROM posts p
					WHERE p.board_id=? AND p.id<>p.root AND p.root IN (${list.map(() => "?").join(",")}) AND ${authorClause}`,
				);
				args.push(caller.boardId, ...list, ...identities);
			} else {
				branches.push(
					`SELECT p.seq,p.id AS message_id,p.root AS thread_id,0 AS direct FROM posts p
					WHERE p.board_id=? AND p.id<>p.root AND p.root IN (SELECT value FROM json_each(?)) AND ${authorClause}`,
				);
				args.push(caller.boardId, JSON.stringify(list), ...identities);
			}
		}
		if (nativeDirects) {
			branches.push(
				`SELECT p.seq,p.id AS message_id,p.root AS thread_id,1 AS direct FROM board_pi_delivery d
				JOIN posts p ON p.seq=d.post_seq AND p.board_id=d.board_id
				WHERE d.board_id=? AND d.target_ref=? AND d.direct=1 AND ${authorClause}`,
			);
			args.push(caller.boardId, caller.agentName, ...identities);
		}

		const unionSql = branches.join(" UNION ALL ");
		const seenClause =
			seen.length > 0
				? " WHERE message_id NOT IN (SELECT value FROM json_each(?))"
				: "";
		if (seen.length > 0) args.push(JSON.stringify(seen));
		const rows = store.db
			.prepare(
				`SELECT message_id,thread_id,MAX(direct) AS direct FROM (${unionSql})${seenClause} GROUP BY seq,message_id,thread_id ORDER BY seq ASC LIMIT 50`,
			)
			.all(...args) as {
			message_id: string;
			thread_id: string;
			direct: number;
		}[];
		return rows.map(({ message_id, thread_id, direct }) => ({
			message_id,
			thread_id,
			direct: direct === 1,
		}));
	} finally {
		store.close();
	}
}

function requirePiRoot(caller: PiBoardBinding) {
	if (
		caller.sessionId !== caller.rootSessionId ||
		caller.agentName !== `/${caller.sessionId}`
	)
		throw new Error("Only the Pi Board owner may route external notices");
}

/** Publish the existing owner's verified directory, never a second Pi identity. */
export function reconcilePiBoardMembers(
	caller: PiBoardBinding,
	refs: readonly string[],
	aliases: [string, string][] = [],
) {
	requirePiRoot(caller);
	if (!existsSync(caller.databasePath)) return;
	const identities = new Map(
		[...new Set([caller.agentName, ...refs])].map((ref) => {
			if (!/^\/[a-zA-Z0-9_.-]+$/.test(ref) || ref === "/root")
				throw new Error("Invalid native Pi Board target");
			return [ref, new Set<string>()] as const;
		}),
	);
	for (const [alias, ref] of aliases) {
		if (alias !== ref && /^\/root(?:\/[a-zA-Z0-9_-]+)*$/.test(alias))
			identities.get(ref)?.add(alias);
	}
	const targets = [...identities].map(([ref, aliases]) => ({
		ref,
		aliases: [...aliases].sort(),
	}));
	const reader = new BoardStore(caller.databasePath, false);
	try {
		const current = reader.readPiEnrollment(
			caller.boardId,
			caller.rootSessionId,
			targets,
		);
		if (current !== false) return current;
	} finally {
		reader.close();
	}
	const writer = new BoardStore(caller.databasePath, true, [], caller.boardId);
	try {
		return writer.reconcilePiEnrollment(
			caller.boardId,
			caller.rootSessionId,
			targets,
		);
	} finally {
		writer.close();
	}
}

export function readPiExternalNotices(
	caller: PiBoardBinding,
	afterSeq: number,
) {
	requirePiRoot(caller);
	if (!Number.isSafeInteger(afterSeq) || afterSeq < 0)
		throw new Error("Invalid Pi Board delivery position");
	if (!existsSync(caller.databasePath))
		return { nextCursor: afterSeq, notices: [] };
	const store = new BoardStore(caller.databasePath, false);
	try {
		return store.hasPiBoard(caller.boardId, caller.rootSessionId)
			? store.piDelivery.poll(caller.boardId, afterSeq)
			: { nextCursor: afterSeq, notices: [] };
	} finally {
		store.close();
	}
}

/** Reusable read-only poller for long-lived Pi Board notice watchers. */
export function openPiExternalNotices(caller: PiBoardBinding) {
	requirePiRoot(caller);
	let store: BoardStore | undefined;
	let closed = false;
	return {
		poll(afterSeq: number) {
			if (closed) return { nextCursor: afterSeq, notices: [] };
			if (!Number.isSafeInteger(afterSeq) || afterSeq < 0)
				throw new Error("Invalid Pi Board delivery position");
			if (!store) {
				if (!existsSync(caller.databasePath))
					return { nextCursor: afterSeq, notices: [] };
				store = new BoardStore(caller.databasePath, false);
			}
			return store.pollPiExternalNotices(
				caller.boardId,
				caller.rootSessionId,
				afterSeq,
			);
		},
		close() {
			closed = true;
			store?.close();
			store = undefined;
		},
	};
}

/** Native-only capabilities; these bindings never come from public Board tool arguments. */
export function executePiBoard(
	caller: PiBoardBinding,
	memberNames: readonly string[],
	params: PiBoardParams,
	requestId: string,
	aliases: [string, string][] = [],
) {
	if (params.action === "status" && caller.sessionId !== caller.rootSessionId)
		throw new Error("Only the parent session can change thread status");
	const write = MUTATIONS.has(params.action);
	if (write) checkMutationBudget(caller.agentName, params);
	validateMutation(params);
	const exists = existsSync(caller.databasePath);
	if (write) {
		const identityAliases = new Map(aliases);
		for (const value of [
			...(params.notify ?? []).filter(
				(ref) => !exists || !SESSION_REF.test(ref),
			),
			...(params.agent === undefined ? [] : [params.agent]),
		]) {
			const path = agentPath(value, caller.legacyAgentName ?? caller.agentName);
			const target = identityAliases.get(path) ?? path;
			if (!memberNames.includes(target))
				throw new Error(`Agent not bound to this tree: ${target}`);
		}
	}

	if (!exists && params.action !== "post") {
		if (
			params.action === "search" ||
			(params.action === "list" && params.channel === undefined)
		)
			return { value: emptyBoardResult(params), recipients: [] };
		throw new Error("This board has no channels or posts yet");
	}
	const store = new BoardStore(caller.databasePath, write, aliases);
	try {
		const scope = {
			source: "pi",
			boardId: caller.boardId,
			rootSessionId: caller.rootSessionId,
			ownerFolder: caller.ownerFolder,
			invocationNamespace: caller.sessionId,
			agentName: caller.agentName,
			...(caller.legacyAgentName
				? { legacyAgentName: caller.legacyAgentName }
				: {}),
			members: memberNames,
		} as const;
		return store.execute(scope, params, requestId);
	} finally {
		store.close();
	}
}
