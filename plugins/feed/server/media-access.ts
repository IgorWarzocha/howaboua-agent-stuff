import { and, eq, invalid, ne, or, query } from "@earendil-works/pi-roam/v1";
import type { LinkAttachment, MediaRef } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { AccessChecker, type FeedCaller } from "./access.ts";
import { PostsTable } from "./tables.ts";
import { optWs, type PostRow, safeJson, type StoreEnv } from "./types.ts";

type Attachments = {
	readonly media?: readonly MediaRef[] | undefined;
	readonly links?: readonly LinkAttachment[] | undefined;
};

function* references({ media, links }: Attachments) {
	yield* media ?? [];
	for (const { preview } of links ?? []) {
		if (preview?.authorAvatar) yield preview.authorAvatar;
		for (const item of [
			...(preview?.media ?? []),
			...(preview?.quote?.media ?? []),
		]) {
			if (item.media)
				yield { id: item.media.id, alt: item.alt || item.media.alt };
		}
	}
}

function postReferences(post: PostRow) {
	return references({
		media: safeJson<MediaRef[]>(post.mediaJson, []),
		links: safeJson<LinkAttachment[]>(post.linksJson, []),
	});
}

// Only existing readable posts can authorize reuse. Check the whole batch
// before writing, without reading files or scanning the timeline once per ID.
export async function authorizeMedia(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	ids: ReadonlySet<string>,
	ctx: RoamContext,
	postId?: string,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const rows = await env.tx(
		(tx) =>
			Promise.all(
				[...ids].map(async (id) => {
					const meta = await tx.get(env.tables.media, { id });
					if (!meta) throw invalid("args", "Media not found");
					const allowed =
						caller.kind === "server" ||
						meta.uploaderId === viewerId ||
						!!(await tx.get(env.tables.mediaUploads, {
							mediaId: id,
							uploaderId: viewerId,
						}));
					return { meta, allowed };
				}),
			),
		ctx,
	);
	const result = new Map<string, MediaRef>();
	const pending = new Set<string>();
	for (const { meta, allowed } of rows) {
		// Uploading the same bytes grants access to the file, not another post's caption.
		result.set(meta.id, {
			id: meta.id,
			mime: meta.mime,
			size: meta.size,
			alt: "",
		});
		if (!allowed) pending.add(meta.id);
	}
	if (postId) {
		const hinted = await env.tx(
			(tx) => tx.get(env.tables.posts, { id: postId }),
			ctx,
		);
		if (
			hinted &&
			!hinted.deleted &&
			(await access.canReadWorkspace(optWs(hinted.workspace)))
		) {
			for (const ref of postReferences(hinted)) {
				if (!ids.has(ref.id)) continue;
				result.get(ref.id)!.alt = ref.alt;
				pending.delete(ref.id);
				break;
			}
		}
	}
	if (!pending.size) return result;
	const candidates = query(PostsTable)
		.where((r) =>
			and(
				eq(r.deleted, false),
				or(ne(r.mediaJson, "[]"), ne(r.linksJson, "[]")),
			),
		)
		.orderBy((r) => r.createdAt, "desc");
	for await (const post of env.tables.posts.rows(candidates, ctx)) {
		for (const ref of postReferences(post)) {
			if (!pending.has(ref.id)) continue;
			if (!(await access.canReadWorkspace(optWs(post.workspace)))) break;
			result.get(ref.id)!.alt = ref.alt;
			pending.delete(ref.id);
			if (!pending.size) return result;
		}
	}
	throw invalid("args", "You do not have access to this media");
}

export async function requireAttachmentAccess(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	attachments: Attachments,
	ctx: RoamContext,
) {
	const ids = new Set(Array.from(references(attachments), (ref) => ref.id));
	if (ids.size) await authorizeMedia(env, caller, viewerId, ids, ctx);
}
