import {
	admin,
	arr,
	bool,
	bytes,
	editor,
	EpochMs,
	type IdOf,
	int,
	map,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	ThingId,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { messages } from "./messages.ts";
import { feedPlugin } from "./plugin.ts";

export const FEED_SWITCHES = [
	"read",
	"post",
	"reply",
	"react",
	"follow",
] as const;
export const FeedSwitch = oneOf(...FEED_SWITCHES);
export type FeedSwitch = Static<typeof FeedSwitch>;

export const FeedGuardrails = obj({
	maxBotChainDepth: int({ min: 0, max: 50 }),
	botCooldownSeconds: int({ min: 0, max: 3600 }),
	pauseBotAuto: bool(),
});
export type FeedGuardrails = Static<typeof FeedGuardrails>;

export const DEFAULT_GUARDRAILS: FeedGuardrails = {
	maxBotChainDepth: 6,
	botCooldownSeconds: 20,
	pauseBotAuto: false,
};

export const FeedKind = feedPlugin.thing("tools", {
	implements: AgentTools,
	version: 1,
	override: true,
	make: { atLeast: { people: editor, agents: admin } },
	state: {
		disabled: arr(FeedSwitch),
		maxBotChainDepth: int({ min: 0, max: 50 }),
		botCooldownSeconds: int({ min: 0, max: 3600 }),
		pauseBotAuto: bool(),
	},
	methods: {
		switchTool: method(obj({ tool: FeedSwitch, on: bool() }), arr(FeedSwitch)),
		setGuardrails: method(FeedGuardrails, FeedGuardrails),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"disabled",
				"maxBotChainDepth",
				"botCooldownSeconds",
				"pauseBotAuto",
			],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["read"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: ["read", "switchTool", "setGuardrails"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({
		disabled: arr(FeedSwitch),
		maxBotChainDepth: int({ min: 0, max: 50 }),
		botCooldownSeconds: int({ min: 0, max: 3600 }),
		pauseBotAuto: bool(),
	}),
	seed: {
		name: "Feed",
		input: {
			disabled: [],
			...DEFAULT_GUARDRAILS,
		},
	},
});

export type FeedId = IdOf<typeof FeedKind>;
export const FeedId = str<FeedId>();

/** Mention a Feed post in any chat (`@` autocomplete + worker expansion). */
export const FeedPostMention = defineMentionType(
	feedPlugin.id("post"),
	obj({ postId: str({ min: 1, max: 128 }) }),
);

export const ActorKind = oneOf(
	"person",
	"bot",
	"guest",
	"session",
	"routine",
	"github",
);
export type ActorKind = Static<typeof ActorKind>;

export const Actor = obj({
	id: str(),
	kind: ActorKind,
	handle: str(),
	name: str(),
	about: str(),
	face: str(),
	session: opt(SessionId),
	person: opt(PersonId),
	workspace: opt(WorkspaceId),
	busy: opt(bool()),
	activeJob: opt(str()),
	connected: opt(bool()),
	followersCount: opt(int()),
	followingCount: opt(int()),
	postsCount: opt(int()),
	following: opt(bool()),
});
export type Actor = Static<typeof Actor>;

export const MentionGroupKind = oneOf("builtin", "role", "group");
export const MentionGroup = obj({
	id: str(),
	handle: str(),
	name: str(),
	kind: MentionGroupKind,
	description: str(),
	count: int({ min: 0 }),
});
export type MentionGroup = Static<typeof MentionGroup>;

export const MediaRef = obj({
	id: str({ min: 1, max: 128 }),
	mime: str({ min: 1, max: 128 }),
	alt: str({ max: 1_000 }),
	width: opt(int({ min: 1, max: 20_000 })),
	height: opt(int({ min: 1, max: 20_000 })),
	size: int({ min: 0 }),
});
export type MediaRef = Static<typeof MediaRef>;

export const PollOption = obj({
	id: str({ min: 1, max: 64 }),
	label: str({ min: 1, max: 120 }),
});
export type PollOption = Static<typeof PollOption>;

export const PollSpec = obj({
	question: opt(str({ max: 280 })),
	options: arr(PollOption, { min: 2, max: 10 }),
	multi: opt(bool()),
	durationMinutes: opt(int({ min: 5, max: 10_080 })),
	expiresAt: opt(EpochMs),
});
export type PollSpec = Static<typeof PollSpec>;

export const CardAttachment = obj({
	code: str({ min: 1, max: 32_000 }),
	title: opt(str({ max: 200 })),
});
export type CardAttachment = Static<typeof CardAttachment>;

export const LinkKind = oneOf("session", "workspace", "document", "url");
export type LinkKind = Static<typeof LinkKind>;

export const LinkPreviewMedia = obj({
	kind: oneOf("image", "video", "gif"),
	media: opt(MediaRef),
	url: opt(str({ max: 2_000 })),
	alt: opt(str({ max: 1_000 })),
	width: opt(int({ min: 1, max: 20_000 })),
	height: opt(int({ min: 1, max: 20_000 })),
	durationSec: opt(int({ min: 0, max: 86_400 })),
});
export type LinkPreviewMedia = Static<typeof LinkPreviewMedia>;

export const LinkPreviewQuote = obj({
	url: opt(str({ max: 2_000 })),
	authorName: str({ max: 160 }),
	authorHandle: opt(str({ max: 80 })),
	text: str({ max: 2_000 }),
	media: opt(arr(LinkPreviewMedia, { max: 4 })),
});
export type LinkPreviewQuote = Static<typeof LinkPreviewQuote>;

export const LinkPreview = obj({
	kind: oneOf("x", "article", "link"),
	url: str({ max: 2_000 }),
	site: opt(str({ max: 120 })),
	title: opt(str({ max: 300 })),
	text: opt(str({ max: 8_000 })),
	authorName: opt(str({ max: 160 })),
	authorHandle: opt(str({ max: 80 })),
	authorAvatar: opt(MediaRef),
	publishedAt: opt(EpochMs),
	media: opt(arr(LinkPreviewMedia, { max: 4 })),
	quote: opt(LinkPreviewQuote),
});
export type LinkPreview = Static<typeof LinkPreview>;

export const LinkAttachment = obj({
	kind: LinkKind,
	label: str({ min: 1, max: 200 }),
	workspace: opt(WorkspaceId),
	session: opt(SessionId),
	entry: opt(int({ min: 0 })),
	thing: opt(ThingId),
	url: opt(str({ max: 2_000 })),
	preview: opt(LinkPreview),
});
export type LinkAttachment = Static<typeof LinkAttachment>;

export const ReactionSummary = obj({
	emoji: str({ min: 1, max: 32 }),
	count: int({ min: 0 }),
	mine: bool(),
});
export type ReactionSummary = Static<typeof ReactionSummary>;

/** Non-recursive summary for embedded quoted/reposted posts so schemas stay flat. */
export const PostSummary = obj({
	id: str(),
	createdAt: EpochMs,
	editedAt: opt(EpochMs),
	workspace: nullable(WorkspaceId),
	workspaceName: opt(str()),
	sourceSession: nullable(SessionId),
	sourceEntry: nullable(int()),
	author: Actor,
	text: str(),
	media: arr(MediaRef),
	card: nullable(CardAttachment),
	poll: nullable(PollSpec),
	links: arr(LinkAttachment),
	deleted: bool(),
});
export type PostSummary = Static<typeof PostSummary>;

export const Post = obj({
	id: str(),
	createdAt: EpochMs,
	editedAt: opt(EpochMs),
	workspace: nullable(WorkspaceId),
	workspaceName: opt(str()),
	sourceSession: nullable(SessionId),
	sourceEntry: nullable(int()),
	author: Actor,
	text: str(),
	replyTo: nullable(str()),
	rootId: nullable(str()),
	quoteOf: nullable(str()),
	quotedPost: opt(nullable(PostSummary)),
	repostOf: nullable(str()),
	repostedPost: opt(nullable(PostSummary)),
	mentions: arr(str()),
	tags: arr(str()),
	media: arr(MediaRef),
	card: nullable(CardAttachment),
	poll: nullable(PollSpec),
	pollCounts: opt(map(int())),
	myPollVotes: opt(arr(str())),
	links: arr(LinkAttachment),
	replyCount: int(),
	repostCount: int(),
	quoteCount: int(),
	reactions: arr(ReactionSummary),
	bookmarked: bool(),
	reposted: bool(),
	depth: int(),
	deleted: bool(),
});
export type Post = Static<typeof Post>;

export const NotificationKind = oneOf(
	"mention",
	"reply",
	"quote",
	"repost",
	"react",
	"follow",
);
export type NotificationKind = Static<typeof NotificationKind>;

export const Notification = obj({
	id: str(),
	kind: NotificationKind,
	actor: Actor,
	postId: nullable(str()),
	postExcerpt: str(),
	read: bool(),
	createdAt: EpochMs,
});
export type Notification = Static<typeof Notification>;
export const MarkNotificationsRead = obj({
	upTo: str(),
	includeOlder: opt(bool()),
});

export const TrendingTag = obj({
	tag: str(),
	count: int(),
});
export type TrendingTag = Static<typeof TrendingTag>;

export const TimelineTab = oneOf(
	"all",
	"following",
	"media",
	"project",
	"tag",
	"profile",
);
export type TimelineTab = Static<typeof TimelineTab>;

export const MuteTargetKind = oneOf("actor", "tag", "workspace");
export type MuteTargetKind = Static<typeof MuteTargetKind>;

export const MuteItem = obj({
	targetKind: MuteTargetKind,
	targetId: str(),
});
export type MuteItem = Static<typeof MuteItem>;

export const MAX_POST_TEXT = 4_000;
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const MAX_MEDIA_PER_POST = 4;
export const MAX_LINKS_PER_POST = 8;
export const DEFAULT_PAGE_LIMIT = 30;
export const MAX_PAGE_LIMIT = 100;

export const TimelinePage = obj({
	posts: arr(Post),
	nextCursor: nullable(str()),
	latestAt: EpochMs,
});
export type TimelinePage = Static<typeof TimelinePage>;

export const Bookmark = obj({ id: str(), createdAt: EpochMs, post: Post });
export type Bookmark = Static<typeof Bookmark>;

export const BookmarkPage = obj({
	items: arr(Bookmark),
	nextCursor: nullable(str()),
});
export type BookmarkPage = Static<typeof BookmarkPage>;

export const ComposeInput = obj({
	text: str({ max: MAX_POST_TEXT }),
	workspace: opt(nullable(WorkspaceId)),
	replyTo: opt(nullable(str())),
	quoteOf: opt(nullable(str())),
	media: opt(arr(MediaRef, { max: MAX_MEDIA_PER_POST })),
	card: opt(nullable(CardAttachment)),
	poll: opt(nullable(PollSpec)),
	links: opt(arr(LinkAttachment, { max: MAX_LINKS_PER_POST })),
	mentionedActorIds: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
	skipUnfurl: opt(bool()),
	requestId: opt(str({ max: 128 })),
});
export type ComposeInput = Static<typeof ComposeInput>;

export const ScheduledPost = obj({
	id: str(),
	scheduledFor: EpochMs,
	createdAt: EpochMs,
	text: str(),
	workspace: nullable(WorkspaceId),
	mediaCount: int(),
	hasPoll: bool(),
});
export type ScheduledPost = Static<typeof ScheduledPost>;

const uploadFields = {
	mime: str({ min: 1, max: 128 }),
	alt: opt(str({ max: 1_000 })),
	dataBase64: str({ min: 1 }),
};
export const UploadMediaInput = obj(uploadFields);
export type UploadMediaInput = Static<typeof UploadMediaInput>;

export const FeedApi = feedPlugin.remote("api", {
	version: 8,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId, name: str() }),
	state: {
		revision: int(),
	},
	methods: {
		timeline: method(
			obj({
				tab: TimelineTab,
				workspace: opt(WorkspaceId),
				tag: opt(str()),
				actorId: opt(str()),
				includeReplies: opt(bool()),
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			TimelinePage,
		),
		unavailablePosts: method(
			obj({ ids: arr(str({ min: 1 }), { max: MAX_PAGE_LIMIT }) }),
			arr(str()),
		),
		thread: method(
			obj({ postId: str({ min: 1 }) }),
			obj({
				parents: arr(Post),
				post: Post,
				replies: arr(Post),
			}),
		),
		search: method(
			obj({
				query: str({ max: 300 }),
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			obj({
				posts: arr(Post),
				actors: arr(Actor),
				nextCursor: nullable(str()),
			}),
		),
		notifications: method(
			obj({
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			obj({
				items: arr(Notification),
				nextCursor: nullable(str()),
			}),
		),
		markNotificationsRead: method(MarkNotificationsRead, nul()),
		bookmarks: method(
			obj({
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			BookmarkPage,
		),
		actors: method(
			obj({
				kind: opt(ActorKind),
				query: opt(str({ max: 200 })),
			}),
			obj({
				actors: arr(Actor),
				active: arr(Actor),
				trending: arr(TrendingTag),
			}),
		),
		mentionGroups: method(
			obj({
				workspace: opt(WorkspaceId),
			}),
			arr(MentionGroup),
		),
		mentionTarget: method(
			obj({
				postId: str({ min: 1 }),
				handle: str({ min: 1, max: 64 }),
				editedAt: opt(EpochMs),
			}),
			nullable(str()),
		),
		profile: method(
			obj({ actorId: str({ min: 1 }) }),
			obj({
				actor: Actor,
				pinnedPost: opt(nullable(Post)),
			}),
		),
		updateProfile: method(
			obj({
				handle: opt(str({ min: 1, max: 32, pattern: "^[a-zA-Z0-9._-]+$" })),
				bio: opt(str({ max: 280 })),
			}),
			Actor,
		),
		compose: method(ComposeInput, Post),
		editPost: method(
			obj({
				postId: str({ min: 1 }),
				text: str({ max: MAX_POST_TEXT }),
				mentionedActorIds: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
			}),
			Post,
		),
		repost: method(
			obj({ postId: str({ min: 1 }) }),
			obj({ reposted: bool(), count: int() }),
		),
		deletePost: method(obj({ postId: str({ min: 1 }) }), nul()),
		reactionNames: method(
			obj({ postId: str({ min: 1 }), emoji: str({ min: 1, max: 32 }) }),
			arr(obj({ name: str(), handle: str() })),
		),
		toggleReact: method(
			obj({
				postId: str({ min: 1 }),
				emoji: str({ min: 1, max: 32 }),
			}),
			obj({ reactions: arr(ReactionSummary) }),
		),
		toggleBookmark: method(
			obj({ postId: str({ min: 1 }) }),
			obj({ bookmarked: bool() }),
		),
		toggleFollow: method(
			obj({ actorId: str({ min: 1 }) }),
			obj({ following: bool(), followersCount: int() }),
		),
		toggleMute: method(
			obj({
				targetKind: MuteTargetKind,
				targetId: str({ min: 1, max: 200 }),
			}),
			obj({ muted: bool() }),
		),
		mutes: method(obj({}), arr(MuteItem)),
		votePoll: method(
			obj({
				postId: str({ min: 1 }),
				optionIds: arr(str({ min: 1, max: 64 }), { max: 10 }),
			}),
			obj({
				counts: map(int()),
				mine: arr(str()),
			}),
		),
		uploadMedia: method(
			obj({ ...uploadFields, workspace: opt(nullable(WorkspaceId)) }),
			MediaRef,
		),
		getMedia: method(obj({ id: str({ min: 1, max: 128 }) }), bytes()),
		unfurl: method(
			obj({
				workspace: opt(nullable(WorkspaceId)),
				url: str({ min: 1, max: 2_000 }),
			}),
			nullable(LinkAttachment),
		),
		schedulePost: method(
			obj({
				input: ComposeInput,
				scheduledFor: EpochMs,
			}),
			ScheduledPost,
		),
		scheduledPosts: method(obj({}), arr(ScheduledPost)),
		cancelScheduled: method(obj({ id: str({ min: 1 }) }), nul()),
		startSession: method(
			obj({
				postId: str({ min: 1 }),
				workspace: opt(WorkspaceId),
				targetSession: opt(SessionId),
				prompt: opt(str({ max: 4_000 })),
			}),
			obj({ session: SessionId }),
		),
	},
});

export const FeedInbox = feedPlugin.remote("inbox", {
	version: 1,
	params: { person: PersonId },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		unreadCount: int(),
	},
	methods: {},
});

export const FeedWorkerApi = feedPlugin.remote("worker", {
	version: 4,
	params: { conversation: oneOf("main", "other") },
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		read: method(
			obj({
				tab: opt(TimelineTab),
				workspace: opt(WorkspaceId),
				tag: opt(str()),
				actorId: opt(str()),
				includeReplies: opt(bool()),
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			TimelinePage,
		),
		thread: method(
			obj({ postId: str({ min: 1 }) }),
			obj({
				parents: arr(Post),
				post: Post,
				replies: arr(Post),
			}),
		),
		search: method(
			obj({
				query: str({ max: 300 }),
				before: opt(str()),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			obj({
				posts: arr(Post),
				actors: arr(Actor),
				nextCursor: nullable(str()),
			}),
		),
		mentions: method(
			obj({
				sinceMs: opt(EpochMs),
				limit: opt(int({ min: 1, max: MAX_PAGE_LIMIT })),
			}),
			obj({
				posts: arr(Post),
			}),
		),
		post: method(ComposeInput, Post),
		edit: method(
			obj({
				postId: str({ min: 1 }),
				text: str({ max: MAX_POST_TEXT }),
				mentionedActorIds: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
			}),
			Post,
		),
		deletePost: method(obj({ postId: str({ min: 1 }) }), nul()),
		schedulePost: method(
			obj({
				input: ComposeInput,
				scheduledFor: EpochMs,
			}),
			ScheduledPost,
		),
		scheduledPosts: method(obj({}), arr(ScheduledPost)),
		cancelScheduled: method(obj({ id: str({ min: 1 }) }), nul()),
		checkPost: method(obj({ postId: str({ min: 1 }) }), bool()),
		reply: method(
			obj({
				postId: str({ min: 1 }),
				text: str({ max: MAX_POST_TEXT }),
				workspace: opt(nullable(WorkspaceId)),
				media: opt(arr(MediaRef, { max: MAX_MEDIA_PER_POST })),
				card: opt(nullable(CardAttachment)),
				poll: opt(nullable(PollSpec)),
				links: opt(arr(LinkAttachment, { max: MAX_LINKS_PER_POST })),
				mentionedActorIds: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
				requestId: opt(str({ max: 128 })),
			}),
			Post,
		),
		quote: method(
			obj({
				postId: str({ min: 1 }),
				text: str({ max: MAX_POST_TEXT }),
				workspace: opt(nullable(WorkspaceId)),
				media: opt(arr(MediaRef, { max: MAX_MEDIA_PER_POST })),
				card: opt(nullable(CardAttachment)),
				poll: opt(nullable(PollSpec)),
				links: opt(arr(LinkAttachment, { max: MAX_LINKS_PER_POST })),
				mentionedActorIds: opt(arr(str({ min: 1, max: 128 }), { max: 32 })),
				requestId: opt(str({ max: 128 })),
			}),
			Post,
		),
		repost: method(
			obj({ postId: str({ min: 1 }) }),
			obj({ reposted: bool(), count: int() }),
		),
		react: method(
			obj({
				postId: str({ min: 1 }),
				emoji: str({ min: 1, max: 32 }),
			}),
			obj({ reactions: arr(ReactionSummary) }),
		),
		follow: method(
			obj({ actorId: str({ min: 1 }) }),
			obj({ following: bool(), followersCount: int() }),
		),
		actors: method(
			obj({
				kind: opt(ActorKind),
				query: opt(str({ max: 200 })),
			}),
			obj({
				actors: arr(Actor),
				active: arr(Actor),
				trending: arr(TrendingTag),
			}),
		),
		votePoll: method(
			obj({
				postId: str({ min: 1 }),
				optionIds: arr(str({ min: 1, max: 64 }), { max: 10 }),
			}),
			obj({
				counts: map(int()),
				mine: arr(str()),
			}),
		),
		uploadMedia: method(UploadMediaInput, MediaRef),
		getMedia: method(
			obj({
				id: str({ min: 1, max: 128 }),
				postId: opt(str({ min: 1 })),
			}),
			obj({
				id: str(),
				mime: str(),
				alt: str(),
				size: int({ min: 0 }),
				data: bytes(),
			}),
		),
	},
});

/** Only the server can seed a chat after checking access to both it and the post. */
export const FeedSeed = feedPlugin.remote("seed", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		send: method(
			obj({ text: str(), person: PersonId, name: str(), requestId: str() }),
			nul(),
		),
	},
});
