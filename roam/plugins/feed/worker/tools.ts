// Compact single-tool Feed surface with {} deferred discovery and switch gating.
import {
	agentTool,
	arr,
	bool,
	epochOf,
	int,
	lit,
	obj,
	oneOf,
	opt,
	str,
	union,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	chord,
	type ExecutionEnv,
	type ImageProcessor,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
	topLevel,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Actor,
	ActorKind,
	CardAttachment,
	FeedKind,
	type FeedSwitch,
	FeedWorkerApi,
	LinkAttachment,
	MAX_MEDIA_PER_POST,
	type MediaRef,
	PollSpec,
	TimelineTab,
} from "../contract.ts";
import type { CardValidatorService } from "../registries.ts";
import { formatPost } from "../format-post.ts";
import { readMedia } from "./media.ts";
import { DESCRIPTION, formatDiscovery } from "./tool-copy.ts";

export const FEED_TOOL = agentTool(FeedKind.name, "feed");

const FeedAction = oneOf(
	"read",
	"thread",
	"read_media",
	"search",
	"mentions",
	"actors",
	"post",
	"edit",
	"delete",
	"schedule",
	"scheduled",
	"cancel_scheduled",
	"reply",
	"quote",
	"repost",
	"react",
	"follow",
	"vote_poll",
);

const ACTION_SWITCH: Readonly<Record<string, FeedSwitch>> = {
	read: "read",
	thread: "read",
	read_media: "read",
	search: "read",
	mentions: "read",
	actors: "read",
	scheduled: "read",
	post: "post",
	edit: "post",
	delete: "post",
	schedule: "post",
	cancel_scheduled: "post",
	quote: "post",
	repost: "post",
	reply: "reply",
	react: "react",
	vote_poll: "react",
	follow: "follow",
};

const FeedImageOutput = obj({
	type: lit("image"),
	id: str(),
	mimeType: str(),
	data: str(),
	image_url: str(),
	alt: str(),
	size: int({ min: 0 }),
});

const FeedOutput = union([str(), FeedImageOutput]);

const INLINE_IMAGE_MIMES = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
]);

const MAX_INLINE_SVG_CHARS = 16_384;

function parseScheduledFor(raw: string) {
	const trimmed = raw.trim();
	const rel = /^in\s+(\d+)\s*([mhd])$/iu.exec(trimmed);
	if (rel) {
		const amount = Number(rel[1]);
		const unit = rel[2]!.toLowerCase();
		const factor =
			unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
		if (amount > 0) return epochOf(Date.now() + amount * factor);
	}
	const parsed = Date.parse(trimmed);
	if (Number.isFinite(parsed)) return epochOf(parsed);
	throw new Error(
		'scheduled_for must be an ISO-8601 timestamp (e.g. "2027-01-05T09:00:00Z") or relative ("in 30m", "in 2h", "in 1d").',
	);
}

function formatActor(a: Actor): string {
	const status = a.busy ? " [busy]" : a.connected ? " [online]" : "";
	return `- ${a.id}: @${a.handle} (${a.name}, ${a.kind})${status}${a.about ? ` — ${a.about}` : ""}`;
}

function validateCard(
	card: { code: string; title?: string } | undefined,
	validator: () => CardValidatorService | undefined,
) {
	if (!card) return;
	const svc = validator();
	if (!svc) return;
	const errors = svc.validate(card.code);
	if (errors.length > 0) {
		throw new Error(`Invalid card: ${errors.join("; ")}`);
	}
}

async function resolveMedia(
	mediaPaths: readonly string[] = [],
	imageIds: readonly string[] = [],
	audioIds: readonly string[] = [],
	env: ExecutionEnv | undefined,
	context: Parameters<typeof chord>[1],
): Promise<MediaRef[] | undefined> {
	const count = mediaPaths.length + imageIds.length + audioIds.length;
	if (!count) return undefined;
	if (count > MAX_MEDIA_PER_POST)
		throw new Error(
			`Feed allows up to ${MAX_MEDIA_PER_POST} attachments across media_paths, image_ids and audio_ids.`,
		);
	const sources = [
		...mediaPaths,
		...imageIds.map((image) => ({ image })),
		...audioIds.map((audio) => ({ audio })),
	];
	const refs: MediaRef[] = [];
	for (const source of sources) {
		const loaded = await readMedia(source, env, context);
		const ref = await chord(
			async (ctx) =>
				(await ctx.get(FeedWorkerApi, { conversation: "other" })).uploadMedia(
					loaded,
					ctx,
				),
			context,
		);
		refs.push(ref);
	}
	return refs;
}

function need(action: string, field: string, value: string | undefined) {
	const trimmed = value?.trim();
	if (!trimmed) {
		throw new Error(`Feed action "${action}" needs ${field}. {}→actions+args`);
	}
	return trimmed;
}

const FeedParameters = obj({
	action: opt(FeedAction),
	post_id: opt(str({ min: 1 })),
	media_id: opt(str({ min: 1, max: 128 })),
	text: opt(str({ max: 4000 })),
	query: opt(str({ max: 300 })),
	tab: opt(TimelineTab),
	tag: opt(str()),
	actor: opt(str({ min: 1 })),
	mention_actor_ids: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
	emoji: opt(str({ min: 1, max: 32 })),
	option_ids: opt(arr(str({ min: 1, max: 64 }), { max: 10 })),
	media_paths: opt(arr(str({ min: 1 }), { max: MAX_MEDIA_PER_POST })),
	image_ids: opt(arr(str({ min: 1, max: 128 }), { max: MAX_MEDIA_PER_POST })),
	audio_ids: opt(arr(str({ min: 1, max: 128 }), { max: MAX_MEDIA_PER_POST })),
	poll: opt(PollSpec),
	card: opt(CardAttachment),
	links: opt(arr(LinkAttachment, { max: 6 })),
	scope: opt(oneOf("global", "project")),
	scheduled_for: opt(str({ min: 1, max: 64 })),
	include_replies: opt(bool()),
	since_ms: opt(int({ min: 0 })),
	before: opt(str()),
	limit: opt(int({ min: 1, max: 50 })),
	kind: opt(ActorKind),
});

export function buildFeedTool(
	disabled: ReadonlySet<string>,
	validator: () => CardValidatorService | undefined,
	parent: () => WorkspaceId | null,
	images?: () => ImageProcessor | undefined,
): CodeModeTool {
	async function project(context: Parameters<typeof chord>[1]) {
		const workspace = parent();
		const info =
			workspace &&
			(await chord(
				async (ctx) => (await ctx.get(Workspace, { workspace })).info.value,
				context,
			));
		if (!info || info.kind !== Project.name)
			throw new Error("This chat isn’t in a project.");
		return info.workspace;
	}

	return defineTool({
		name: FEED_TOOL,
		description: DESCRIPTION,
		parameters: FeedParameters,
		structuredOutputSchema: FeedOutput,
		async execute(args, api, context) {
			if (!args.action) {
				return answered(formatDiscovery(disabled, !!validator()));
			}

			const requiredSwitch = ACTION_SWITCH[args.action];
			if (requiredSwitch && disabled.has(requiredSwitch)) {
				throw new Error(
					`Action "${args.action}" is disabled in Feed settings.\n${formatDiscovery(disabled, !!validator())}`,
				);
			}

			const conversation = (await topLevel(api, context)) ? "main" : "other";
			switch (args.action) {
				case "read": {
					const workspace =
						args.tab === "project" ? await project(context) : undefined;
					const page = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).read(
								{
									tab: args.tab ?? "all",
									...(workspace ? { workspace } : {}),
									...(args.tag !== undefined ? { tag: args.tag } : {}),
									...(args.actor !== undefined ? { actorId: args.actor } : {}),
									...(args.include_replies !== undefined
										? { includeReplies: args.include_replies }
										: {}),
									...(args.before !== undefined ? { before: args.before } : {}),
									...(args.limit !== undefined ? { limit: args.limit } : {}),
								},
								ctx,
							),
						context,
					);
					const out = page.posts.length
						? `${page.posts.map(formatPost).join("\n\n")}${page.nextCursor ? `\n\nnextCursor: ${page.nextCursor}` : ""}`
						: "No posts.";
					return answered(out);
				}

				case "thread": {
					const postId = need("thread", "post_id", args.post_id);
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).thread(
								{ postId },
								ctx,
							),
						context,
					);
					const parts: string[] = [];
					if (res.parents.length) {
						parts.push(`Parents:\n${res.parents.map(formatPost).join("\n\n")}`);
					}
					parts.push(`Post:\n${formatPost(res.post)}`);
					if (res.replies.length) {
						parts.push(
							`Replies (${res.replies.length}):\n${res.replies.map(formatPost).join("\n\n")}`,
						);
					}
					return answered(parts.join("\n\n---\n\n"));
				}

				case "read_media": {
					const mediaId = need("read_media", "media_id", args.media_id);
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).getMedia(
								{
									id: mediaId,
									...(args.post_id ? { postId: args.post_id } : {}),
								},
								ctx,
							),
						context,
					);
					const mime = res.mime.trim().toLowerCase();
					if (mime === "image/svg+xml") {
						const svg = Buffer.from(res.data).toString("utf8");
						const clipped =
							svg.length > MAX_INLINE_SVG_CHARS
								? `${svg.slice(0, MAX_INLINE_SVG_CHARS)}\n…(truncated)`
								: svg;
						return answered(
							`Feed SVG ${res.id} (${res.size} bytes)${res.alt ? ` — alt: ${res.alt}` : ""}\n${clipped}`,
						);
					}
					if (INLINE_IMAGE_MIMES.has(mime)) {
						const processor = images?.();
						const prepared = processor
							? await processor
									.prepare(res.data, mime, {
										maxWidth: 2000,
										maxHeight: 2000,
										maxBytes: 4.5 * 1024 * 1024,
									})
									.catch(() => undefined)
							: undefined;
						const data =
							prepared?.data ?? Buffer.from(res.data).toString("base64");
						const mimeType = prepared?.mimeType ?? mime;
						const summary = `Feed image ${res.id} (${mimeType}, ${res.size} bytes)${res.alt ? ` — alt: ${res.alt}` : ""}`;
						return {
							output: [
								{ type: "text" as const, text: summary },
								{ type: "image" as const, data, mimeType },
							],
							structuredOutput: {
								type: "image" as const,
								id: res.id,
								mimeType,
								data,
								image_url: `data:${mimeType};base64,${data}`,
								alt: res.alt,
								size: res.size,
							},
						};
					}
					return answered(
						`Feed media ${res.id} (${mime}, ${res.size} bytes)${res.alt ? ` — alt: ${res.alt}` : ""}. Inline image preview is only supported for PNG, JPEG, GIF, WebP, and SVG.`,
					);
				}

				case "search": {
					const q = args.query?.trim() ?? "";
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).search(
								{
									query: q,
									...(args.before !== undefined ? { before: args.before } : {}),
									...(args.limit !== undefined ? { limit: args.limit } : {}),
								},
								ctx,
							),
						context,
					);
					const sections: string[] = [];
					if (res.actors.length) {
						sections.push(`Actors:\n${res.actors.map(formatActor).join("\n")}`);
					}
					if (res.posts.length) {
						sections.push(`Posts:\n${res.posts.map(formatPost).join("\n\n")}`);
					}
					if (res.nextCursor) sections.push(`nextCursor: ${res.nextCursor}`);
					return answered(sections.join("\n\n") || "No matches.");
				}

				case "mentions": {
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).mentions(
								{
									...(args.since_ms !== undefined
										? { sinceMs: epochOf(args.since_ms) }
										: {}),
									...(args.limit !== undefined ? { limit: args.limit } : {}),
								},
								ctx,
							),
						context,
					);
					const out = res.posts.length
						? res.posts.map(formatPost).join("\n\n")
						: "No new mentions.";
					return answered(out);
				}

				case "actors": {
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).actors(
								{
									...(args.kind !== undefined ? { kind: args.kind } : {}),
									...(args.query !== undefined ? { query: args.query } : {}),
								},
								ctx,
							),
						context,
					);
					const parts: string[] = [];
					if (res.active.length) {
						parts.push(
							`Active now:\n${res.active.map(formatActor).join("\n")}`,
						);
					}
					if (res.actors.length) {
						parts.push(`Actors:\n${res.actors.map(formatActor).join("\n")}`);
					}
					if (res.trending.length) {
						parts.push(
							`Trending: ${res.trending.map((t) => `#${t.tag} (${t.count})`).join(", ")}`,
						);
					}
					return answered(parts.join("\n\n") || "No actors.");
				}

				case "post":
				case "reply":
				case "quote": {
					const action = args.action;
					const postId =
						action === "post"
							? undefined
							: need(action, "post_id", args.post_id);
					const workspace =
						args.scope === "project" ? await project(context) : null;
					validateCard(args.card, validator);
					const media = await resolveMedia(
						args.media_paths,
						args.image_ids,
						args.audio_ids,
						api.env,
						context,
					);
					const input = {
						text: args.text ?? "",
						workspace,
						...(media ? { media } : {}),
						...(args.poll !== undefined ? { poll: args.poll } : {}),
						...(args.card !== undefined ? { card: args.card } : {}),
						...(args.links !== undefined ? { links: args.links } : {}),
						...(args.mention_actor_ids?.length
							? { mentionedActorIds: args.mention_actor_ids }
							: {}),
					};
					const created = await chord(async (ctx) => {
						const feed = await ctx.get(FeedWorkerApi, { conversation });
						if (postId === undefined) return feed.post(input, ctx);
						return action === "reply"
							? feed.reply({ ...input, postId }, ctx)
							: feed.quote({ ...input, postId }, ctx);
					}, context);
					if (action === "reply")
						return answered(`Replied [${created.id}] to [${postId}].`);
					if (action === "quote")
						return answered(`Quoted [${postId}] in [${created.id}].`);
					return answered(`Posted [${created.id}].`);
				}

				case "edit": {
					const postId = need("edit", "post_id", args.post_id);
					const updated = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).edit(
								{
									postId,
									text: args.text ?? "",
									...(args.mention_actor_ids?.length
										? { mentionedActorIds: args.mention_actor_ids }
										: {}),
								},
								ctx,
							),
						context,
					);
					return answered(`Edited [${updated.id}].`);
				}

				case "delete": {
					const postId = need("delete", "post_id", args.post_id);
					await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).deletePost(
								{ postId },
								ctx,
							),
						context,
					);
					return answered(`Deleted [${postId}].`);
				}

				case "schedule": {
					const rawWhen = need("schedule", "scheduled_for", args.scheduled_for);
					const scheduledFor = parseScheduledFor(rawWhen);
					const workspace =
						args.scope === "project" ? await project(context) : null;
					validateCard(args.card, validator);
					const media = await resolveMedia(
						args.media_paths,
						args.image_ids,
						args.audio_ids,
						api.env,
						context,
					);
					const input = {
						text: args.text ?? "",
						workspace,
						...(media ? { media } : {}),
						...(args.poll !== undefined ? { poll: args.poll } : {}),
						...(args.card !== undefined ? { card: args.card } : {}),
						...(args.links !== undefined ? { links: args.links } : {}),
						...(args.mention_actor_ids?.length
							? { mentionedActorIds: args.mention_actor_ids }
							: {}),
					};
					const created = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).schedulePost(
								{ input, scheduledFor },
								ctx,
							),
						context,
					);
					const when = `${new Date(created.scheduledFor).toISOString().slice(0, 16)}Z`;
					return answered(`Scheduled [${created.id}] for ${when}.`);
				}

				case "scheduled": {
					const items = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).scheduledPosts(
								{},
								ctx,
							),
						context,
					);
					if (!items.length) return answered("No scheduled posts.");
					const lines = items.map((item) => {
						const when = `${new Date(item.scheduledFor).toISOString().slice(0, 16)}Z`;
						const snippet = item.text.replaceAll(/\s+/gu, " ").slice(0, 140);
						const extras = [
							item.mediaCount ? `media:${item.mediaCount}` : "",
							item.hasPoll ? "poll" : "",
						]
							.filter(Boolean)
							.join(" ");
						return `- [${item.id}] ${when}${extras ? ` (${extras})` : ""}: ${snippet || "(no text)"}`;
					});
					return answered(lines.join("\n"));
				}

				case "cancel_scheduled": {
					const id = need("cancel_scheduled", "post_id", args.post_id);
					await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).cancelScheduled(
								{ id },
								ctx,
							),
						context,
					);
					return answered(`Cancelled scheduled post [${id}].`);
				}

				case "repost": {
					const postId = need("repost", "post_id", args.post_id);
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).repost(
								{ postId },
								ctx,
							),
						context,
					);
					return answered(
						res.reposted
							? `Reposted [${postId}] (${res.count}).`
							: `Removed repost of [${postId}] (${res.count}).`,
					);
				}

				case "react": {
					const postId = need("react", "post_id", args.post_id);
					const emoji = need("react", "emoji", args.emoji);
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).react(
								{ postId, emoji },
								ctx,
							),
						context,
					);
					const summary = res.reactions
						.map((r) => `${r.emoji}×${r.count}`)
						.join(" ");
					return answered(`Reactions on [${postId}]: ${summary || "none"}.`);
				}

				case "follow": {
					const actor = need("follow", "actor", args.actor);
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).follow(
								{ actorId: actor },
								ctx,
							),
						context,
					);
					return answered(
						res.following
							? `Following ${actor} (${res.followersCount}).`
							: `Unfollowed ${actor} (${res.followersCount}).`,
					);
				}

				case "vote_poll": {
					const postId = need("vote_poll", "post_id", args.post_id);
					if (!args.option_ids || args.option_ids.length === 0) {
						throw new Error(
							'Feed action "vote_poll" needs option_ids. {}→actions+args',
						);
					}
					const optionIds = args.option_ids;
					const res = await chord(
						async (ctx) =>
							(await ctx.get(FeedWorkerApi, { conversation })).votePoll(
								{ postId, optionIds },
								ctx,
							),
						context,
					);
					const counts = Object.entries(res.counts)
						.map(([k, v]) => `${k}=${v}`)
						.join(", ");
					return answered(`Voted on [${postId}] (${counts || "recorded"}).`);
				}
			}
		},
	});
}
