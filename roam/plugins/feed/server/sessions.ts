import {
	PI_WORKSPACE,
	SelectionList,
	sessionOf,
	type SessionId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { feedPlugin, type RoamContext } from "../plugin.ts";
import { type FeedCaller, workspaceOfSession } from "./access.ts";
import { toHandle } from "./parse.ts";
import { sessionActorId } from "./types.ts";

export const FeedSessions = feedPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [],
});

export function sessionActor(session: SessionId, name: string) {
	const label = name || "session-" + session.slice(-6);
	return {
		id: sessionActorId(session),
		kind: "session" as const,
		name: label,
		handle: toHandle(label, "session-" + session.slice(-4)),
		about: "Coding session",
		face: "",
		session,
		workspace: workspaceOfSession(session),
	};
}

// Keep the original worker principal: the broker enforces tool switches,
// network boundaries, private inboxes and the caller's authority on send.
export async function messages(session: SessionId, ctx: RoamContext) {
	if (ctx.principal?.kind !== "worker" || ctx.principal.session !== session)
		return;
	const workspace = workspaceOfSession(session);
	const list = await ctx.get(ThingsList, {
		workspace,
		kind: MessagesKind.name,
		from: "",
	});
	const { rows } = await until(list.list, () => true, ctx);
	const nearest = rows.findLast((row) => !row.hidden);
	if (!nearest) return;
	return withTicks(
		await ctx.get(MessagesKind.contract, { workspace, thing: nearest.thing }),
		"use",
	);
}

export async function directory(caller: FeedCaller, ctx: RoamContext) {
	const found = new Map<SessionId, string>();
	if (caller.kind === "session" && caller.topLevel) {
		const broker = await messages(caller.session, ctx);
		if (!broker) return found;
		let cursor: string | undefined;
		do {
			const page = await broker.list(cursor ? { cursor } : {}, ctx);
			for (const row of page.sessions)
				if (row.may === "start") found.set(row.session, row.name);
			cursor = page.next;
		} while (cursor);
	} else if (
		caller.kind === "person" &&
		ctx.principal?.kind === "person" &&
		ctx.principal.person === caller.person
	) {
		const list = await ctx.get(SelectionList, {
			screen: feedPlugin.id("directory"),
			selection: FeedSessions.name,
			workspace: PI_WORKSPACE,
		});
		try {
			const watch = await list.list.watch(ctx);
			watch.start(async () => {});
			try {
				while (watch.value.moreAfter) await list.more(ctx);
				for (const row of watch.value.rows)
					found.set(sessionOf(row.row as WorkspaceId), row.name);
			} finally {
				await watch.stop();
			}
		} finally {
			list.release();
		}
	}
	return found;
}
