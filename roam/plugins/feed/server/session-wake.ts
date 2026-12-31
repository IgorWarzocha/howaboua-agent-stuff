import { type SessionId } from "@earendil-works/pi-roam/v1";
import {
	SessionControl,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { feedPlugin, type RoamContext } from "../plugin.ts";
import {
	canPersonWriteSession,
	workspaceMeta,
	workspaceOfSession,
} from "./access.ts";
import { queryCanReadPost } from "./queries.ts";
import { messages, sessionActor } from "./sessions.ts";
import {
	safeJson,
	sessionActorId,
	type PostRow,
	type StoreEnv,
} from "./types.ts";

// A Feed link, not an excerpt: reading it checks the audience again.
// Never translate a service identity, scheduled post or guest into a person.
export async function wakeSession(
	env: StoreEnv,
	session: SessionId,
	handle: string,
	post: PostRow,
	ctx: RoamContext,
) {
	const sender = ctx.principal;
	if (sender?.kind !== "person" && sender?.kind !== "worker") return;
	if (
		sender.kind === "worker" &&
		(sender.session !== post.sourceSession || session === sender.session)
	)
		return;
	const id = sessionActorId(session);
	if (await env.sessionClaimed(session, ctx)) return;
	const meta = await workspaceMeta(
		workspaceOfSession(session),
		env.runtime(),
		ctx,
	);
	if (
		meta?.kind !== SessionWorkspace.name ||
		sessionActor(session, meta.name).handle !== handle
	)
		return;
	const current = await env.tx(
		(tx) => tx.get(env.tables.posts, { id: post.id }),
		ctx,
	);
	if (
		!current ||
		!safeJson<string[]>(current.mentionActorsJson, []).includes(id)
	)
		return;
	if (
		!(await queryCanReadPost(
			env,
			{ kind: "session", session },
			id,
			post.id,
			ctx,
		))
	)
		return;
	const text =
		'You were mentioned on Feed. Read the thread with {"action":"thread","post_id":"' +
		post.id +
		'"}. Reply on Feed only if useful.';
	const requestId = "feed:" + post.id + ":" + session;
	if (sender.kind === "worker") {
		const broker = await messages(sender.session, ctx);
		await broker?.send(
			{ session, message: text, call: requestId, steer: true },
			ctx,
		);
	} else if (
		post.authorKind === "person" &&
		(await canPersonWriteSession(sender.person, session, env.runtime(), ctx))
	) {
		await env.runtime().host.root(async (root) => {
			const control = await root.get(SessionControl, { session });
			await control.send(
				{
					text,
					author: { kind: "plugin", plugin: feedPlugin.name, name: "Feed" },
					requestId,
					whenBusy: "steer",
				},
				root,
			);
		}, ctx);
	}
}
