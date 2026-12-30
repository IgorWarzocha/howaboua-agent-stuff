// Spawns a new Roam session seeded with a feed post and its thread context.
import {
	invalid,
	type PersonId,
	PI_WORKSPACE,
	type SessionId,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	makeWorkspace,
	type ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { FeedSeed, type Post, type PostSummary } from "../contract.ts";
import { formatPostContent } from "../format-post.ts";
import type { RoamContext } from "../plugin.ts";
import {
	AccessChecker,
	canPersonMakeSession,
	canPersonWriteSession,
	workspaceMeta,
} from "./access.ts";
import { excerpt } from "./parse.ts";

function collectImageRefs(
	posts: readonly (PostSummary | null | undefined)[],
): { readonly id: string; readonly postId: string }[] {
	const refs: { readonly id: string; readonly postId: string }[] = [];
	const seen = new Set<string>();
	for (const p of posts) {
		if (!p || p.deleted) continue;
		for (const item of p.media) {
			if (!item.mime.startsWith("image/") || seen.has(item.id)) continue;
			seen.add(item.id);
			refs.push({ id: item.id, postId: p.id });
		}
		for (const { preview } of p.links) {
			for (const media of [
				...(preview?.media ?? []),
				...(preview?.quote?.media ?? []),
			]) {
				const ref = media.media;
				if (!ref || !ref.mime.startsWith("image/") || seen.has(ref.id))
					continue;
				seen.add(ref.id);
				refs.push({ id: ref.id, postId: p.id });
			}
		}
	}
	return refs;
}

async function formatSeed(
	recipient: AccessChecker,
	post: Post,
	parents: readonly Post[],
	replies: readonly Post[],
	prompt?: string,
): Promise<string> {
	const lines: string[] = [];
	if (prompt?.trim()) {
		lines.push(prompt.trim());
		lines.push("");
		lines.push("---");
		lines.push("");
	}
	lines.push("Started from a Roam Feed post.");
	// Only the selected post is explicitly shared. Automatic context needs recipient access.
	const appendContext = async (heading: string, posts: readonly Post[]) => {
		const visible: string[] = [];
		for (const p of posts) {
			if (!(await recipient.canReadWorkspace(p.workspace))) continue;
			visible.push(
				`- **${p.author.name}** (@${p.author.handle}): ${p.deleted ? "[deleted]" : p.text}`,
			);
		}
		if (visible.length) lines.push("", heading, ...visible);
	};
	await appendContext("## Parent Thread", parents);
	lines.push("");
	lines.push(
		`## Post [${post.id}] by ${post.author.name} (@${post.author.handle})`,
	);
	// Sharing the selected text doesn't grant access to its attachments.
	const canReadPost = await recipient.canReadWorkspace(post.workspace);
	const { quotedPost, repostedPost } = post;
	const visibleRepost =
		repostedPost && (await recipient.canReadWorkspace(repostedPost.workspace))
			? repostedPost
			: null;
	const visibleQuote =
		(!post.repostOf || visibleRepost) &&
		quotedPost &&
		(await recipient.canReadWorkspace(quotedPost.workspace))
			? quotedPost
			: null;
	lines.push(
		formatPostContent({
			...post,
			media: canReadPost ? post.media : [],
			quotedPost: visibleQuote,
			repostedPost: visibleRepost,
		}),
	);
	if (!canReadPost && post.media.length) {
		lines.push("[Attachments unavailable in this session]");
	}
	const imageRefs = collectImageRefs([
		canReadPost ? post : null,
		visibleRepost,
		visibleQuote,
	]);
	if (imageRefs.length > 0) {
		const first = imageRefs[0]!;
		lines.push(
			"",
			`To inspect attached image${imageRefs.length === 1 ? "" : "s"}, use Feed with {"action":"read_media","media_id":"${first.id}","post_id":"${first.postId}"}. If available, pass image results to image(...).`,
		);
	}
	await appendContext("## Replies", replies.slice(0, 20));
	return lines.join("\n");
}

export async function spawnSessionFromPost(
	args: {
		person: PersonId;
		personName: string;
		post: Post;
		parents: readonly Post[];
		replies: readonly Post[];
		workspace?: WorkspaceId;
		targetSession?: SessionId;
		prompt?: string;
	},
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<{ session: SessionId }> {
	const seedFor = (session: SessionId) =>
		formatSeed(
			new AccessChecker({ kind: "session", session }, runtime, ctx),
			args.post,
			args.parents,
			args.replies,
			args.prompt,
		);

	const send = async (session: SessionId) => {
		const text = await seedFor(session);
		await runtime.host.root(async (root) => {
			const target = await root
				.get(FeedSeed, { session })
				.catch((error: unknown) => {
					const reason = args.targetSession
						? "Could not reach chat"
						: "Session created but could not open";
					throw invalid("args", `${reason}: ${String(error)}`);
				});
			await target.send(
				{
					text,
					person: args.person,
					name: args.personName,
					requestId: uuidv7(),
				},
				root,
			);
		}, ctx);
		return { session };
	};

	if (args.targetSession) {
		const allowed = await canPersonWriteSession(
			args.person,
			args.targetSession,
			runtime,
			ctx,
		);
		if (!allowed) {
			throw invalid("args", "You do not have permission to write to this chat");
		}
		return send(args.targetSession);
	}

	let targetWorkspace = args.workspace ?? args.post.workspace ?? PI_WORKSPACE;
	const info = await workspaceMeta(targetWorkspace, runtime, ctx);
	if (info?.kind === SessionWorkspace.name) {
		targetWorkspace = info.parent ?? PI_WORKSPACE;
	}
	if (
		!(await canPersonMakeSession(args.person, targetWorkspace, runtime, ctx))
	) {
		throw invalid(
			"args",
			"You do not have permission to start a session in this workspace",
		);
	}

	const rawName =
		args.prompt?.trim() || args.post.text || `Feed: ${args.post.author.name}`;
	const name = excerpt(rawName, 60) || "Feed discussion";

	const created = await runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		return makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: targetWorkspace,
				name,
				input: {},
				by: { kind: "person", person: args.person },
			},
			root,
		);
	}, ctx);

	return send(created.workspace as unknown as SessionId);
}
