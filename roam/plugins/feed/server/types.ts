// Shared internal types and conversion helpers for FeedStore modules.
import type {
	Columns,
	EpochMs,
	PersonId,
	SessionId,
	Static,
	Table,
	TableDefinition,
	Tx,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type {
	Actor,
	BookmarkPage,
	ComposeInput,
	LinkAttachment,
	MarkNotificationsRead,
	MediaRef,
	MentionGroup,
	MuteItem,
	Notification,
	Post,
	ReactionSummary,
	ScheduledPost,
	TimelineTab,
	TrendingTag,
	UploadMediaInput,
} from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import type {
	CardValidatorService,
	ExternalActor,
	FeedBridgeService,
} from "../registries.ts";
import type { FeedCaller } from "./access.ts";
import type {
	BookmarksTable,
	FollowsTable,
	MediaTable,
	MediaUploadsTable,
	MutesTable,
	NotificationsTable,
	PersonProfilesTable,
	PollVotesTable,
	PostEditsTable,
	PostsTable,
	ReactionsTable,
	RequestDedupeTable,
	ScheduledPostsTable,
} from "./tables.ts";
import type { WakeDispatcher } from "./wake.ts";

export const SCAN_CAP = 500;
export const ACTOR_CACHE_MS = 10_000;

export type PostRow = {
	id: string;
	createdAt: EpochMs;
	workspace: string;
	sourceSession: string;
	sourceEntry: number;
	authorId: string;
	authorKind: string;
	authorJson: string;
	text: string;
	replyTo: string;
	rootId: string;
	quoteOf: string;
	repostOf: string;
	mentionsJson: string;
	mentionActorsJson: string;
	mentionLinksJson: string;
	tagsJson: string;
	mediaJson: string;
	cardJson: string;
	pollJson: string;
	linksJson: string;
	depth: number;
	deleted: boolean;
};

export type ActorIdentity = {
	id: string;
	kind: Actor["kind"];
	handle: string;
	name: string;
	about: string;
	face: string;
	person?: PersonId;
	session?: SessionId;
	workspace?: WorkspaceId;
};

type FeedTables = {
	readonly posts: ReturnType<TableGetter<typeof PostsTable>>;
	readonly reactions: ReturnType<TableGetter<typeof ReactionsTable>>;
	readonly follows: ReturnType<TableGetter<typeof FollowsTable>>;
	readonly bookmarks: ReturnType<TableGetter<typeof BookmarksTable>>;
	readonly mutes: ReturnType<TableGetter<typeof MutesTable>>;
	readonly notifs: ReturnType<TableGetter<typeof NotificationsTable>>;
	readonly profiles: ReturnType<TableGetter<typeof PersonProfilesTable>>;
	readonly votes: ReturnType<TableGetter<typeof PollVotesTable>>;
	readonly media: ReturnType<TableGetter<typeof MediaTable>>;
	readonly mediaUploads: ReturnType<TableGetter<typeof MediaUploadsTable>>;
	readonly dedupe: ReturnType<TableGetter<typeof RequestDedupeTable>>;
	readonly scheduled: ReturnType<TableGetter<typeof ScheduledPostsTable>>;
	readonly edits: ReturnType<TableGetter<typeof PostEditsTable>>;
};

type TableGetter<D> =
	D extends TableDefinition<
		infer C extends Columns,
		infer K extends readonly string[],
		number
	>
		? () => Table<C, K>
		: never;

export type StoreEnv = {
	readonly tables: FeedTables;
	readonly runtime: () => ServerRuntime;
	readonly tx: <T>(fn: (tx: Tx) => Promise<T>, ctx: RoamContext) => Promise<T>;
	readonly bumpRevision: () => void;
	readonly emitUnread: (personId: string, ctx: RoamContext) => Promise<void>;
	readonly sessionClaimed: (
		session: SessionId,
		ctx: RoamContext,
	) => Promise<boolean>;
	readonly loadExternalActors: (
		ctx: RoamContext,
		force?: boolean,
	) => Promise<ExternalActor[]>;
	readonly cardValidator: () => CardValidatorService | undefined;
	readonly waker: WakeDispatcher;
	readonly getLiveCtx: () => RoamContext | undefined;
};

export const optStr = (value: string): string | null => (value ? value : null);
export const optWs = (value: string): WorkspaceId | null =>
	value ? (value as WorkspaceId) : null;
export const optSession = (value: string): SessionId | null =>
	value ? (value as SessionId) : null;
export const optEntry = (value: number): number | null =>
	value >= 0 ? value : null;

export function safeJson<T>(text: string | null | undefined, fallback: T): T {
	if (!text) return fallback;
	try {
		return JSON.parse(text) as T;
	} catch {
		return fallback;
	}
}

export function personActorId(person: PersonId): string {
	return `person:${person}`;
}

export function sessionActorId(session: SessionId): string {
	return `session:${session}`;
}

export type ComposeMeta = {
	requiredBotId?: string;
	sourceSession?: SessionId | null;
	sourceEntry?: number | null;
	mayWakeAgents?: boolean;
};

export interface FeedService {
	sessionBot(
		session: SessionId,
		ctx: RoamContext,
	): Promise<ExternalActor | undefined>;
	getRevision(): number;
	subscribeRevision(fn: (rev: number) => void): () => void;
	getUnread(personId: string, ctx: RoamContext): Promise<number>;
	subscribeUnread(personId: string, fn: (count: number) => void): () => void;
	upsertPerson(
		person: PersonId,
		name: string,
		ctx: RoamContext,
	): Promise<Actor>;
	timeline(
		caller: FeedCaller,
		viewerId: string,
		args: {
			tab: Static<typeof TimelineTab>;
			workspace?: WorkspaceId;
			tag?: string;
			actorId?: string;
			includeReplies?: boolean;
			before?: string;
			limit?: number;
		},
		ctx: RoamContext,
	): Promise<{ posts: Post[]; nextCursor: string | null; latestAt: EpochMs }>;
	unavailablePosts(
		caller: FeedCaller,
		viewerId: string,
		ids: readonly string[],
		ctx: RoamContext,
	): Promise<string[]>;
	reactionNames(
		caller: FeedCaller,
		viewerId: string,
		postId: string,
		ctx: RoamContext,
	): Promise<{ name: string; handle: string; emojis: string[] }[]>;
	canReadPost(
		caller: FeedCaller,
		viewerId: string,
		postId: string,
		ctx: RoamContext,
	): Promise<boolean>;
	thread(
		caller: FeedCaller,
		viewerId: string,
		postId: string,
		ctx: RoamContext,
	): Promise<{ parents: Post[]; post: Post; replies: Post[] }>;
	search(
		caller: FeedCaller,
		viewerId: string,
		args: { query: string; before?: string; limit?: number },
		ctx: RoamContext,
	): Promise<{ posts: Post[]; actors: Actor[]; nextCursor: string | null }>;
	mentions(
		caller: FeedCaller,
		viewerId: string,
		args: { sinceMs?: number; limit?: number },
		ctx: RoamContext,
	): Promise<{ posts: Post[] }>;
	notifications(
		personId: string,
		args: { before?: string; limit?: number },
		ctx: RoamContext,
	): Promise<{ items: Notification[]; nextCursor: string | null }>;
	markNotificationsRead(
		personId: string,
		args: Static<typeof MarkNotificationsRead>,
		ctx: RoamContext,
	): Promise<null>;
	bookmarks(
		caller: FeedCaller,
		viewerId: string,
		args: { before?: string; limit?: number },
		ctx: RoamContext,
	): Promise<BookmarkPage>;
	actors(
		caller: FeedCaller | null,
		viewerId: string,
		args: { kind?: Actor["kind"]; query?: string },
		ctx: RoamContext,
	): Promise<{ actors: Actor[]; active: Actor[]; trending: TrendingTag[] }>;
	mentionGroups(
		caller: FeedCaller,
		viewerId: string,
		workspace: WorkspaceId | null,
		ctx: RoamContext,
	): Promise<MentionGroup[]>;
	mentionTarget(
		caller: FeedCaller,
		viewerId: string,
		args: { postId: string; handle: string; editedAt?: EpochMs },
		ctx: RoamContext,
	): Promise<string | null>;
	profile(
		caller: FeedCaller,
		viewerId: string,
		actorId: string,
		ctx: RoamContext,
	): Promise<{ actor: Actor; pinnedPost: Post | null }>;
	updateProfile(
		person: PersonId,
		name: string,
		args: { handle?: string; bio?: string },
		ctx: RoamContext,
	): Promise<Actor>;
	compose(
		caller: FeedCaller,
		author: ActorIdentity,
		input: Static<typeof ComposeInput>,
		meta: ComposeMeta,
		ctx: RoamContext,
	): Promise<Post>;
	editPost(
		caller: FeedCaller,
		author: ActorIdentity,
		postId: string,
		text: string,
		mentionedActorIds: readonly string[] | undefined,
		ctx: RoamContext,
	): Promise<Post>;
	repost(
		caller: FeedCaller,
		author: ActorIdentity,
		postId: string,
		ctx: RoamContext,
	): Promise<{ reposted: boolean; count: number }>;
	deletePost(
		caller: FeedCaller,
		actorId: string,
		postId: string,
		ctx: RoamContext,
	): Promise<null>;
	toggleReact(
		caller: FeedCaller,
		author: ActorIdentity,
		postId: string,
		emoji: string,
		ctx: RoamContext,
	): Promise<{ reactions: ReactionSummary[] }>;
	toggleBookmark(
		caller: FeedCaller,
		actorId: string,
		postId: string,
		ctx: RoamContext,
	): Promise<{ bookmarked: boolean }>;
	toggleFollow(
		caller: FeedCaller,
		follower: ActorIdentity,
		actorId: string,
		ctx: RoamContext,
	): Promise<{ following: boolean; followersCount: number }>;
	toggleMute(
		actorId: string,
		targetKind: MuteItem["targetKind"],
		targetId: string,
		ctx: RoamContext,
	): Promise<{ muted: boolean }>;
	mutes(actorId: string, ctx: RoamContext): Promise<MuteItem[]>;
	votePoll(
		caller: FeedCaller,
		actorId: string,
		postId: string,
		optionIds: string[],
		ctx: RoamContext,
	): Promise<{ counts: Record<string, number>; mine: string[] }>;
	uploadMedia(
		uploaderId: string,
		input: Static<typeof UploadMediaInput>,
		ctx: RoamContext,
	): Promise<MediaRef>;
	getMedia(
		caller: FeedCaller,
		viewerId: string,
		id: string,
		ctx: RoamContext,
	): Promise<Uint8Array>;
	getMediaRecord(
		caller: FeedCaller,
		viewerId: string,
		id: string,
		postId: string | undefined,
		ctx: RoamContext,
	): Promise<{
		id: string;
		mime: string;
		alt: string;
		size: number;
		data: Uint8Array;
	}>;
	unfurl(
		uploaderId: string,
		url: string,
		ctx: RoamContext,
	): Promise<LinkAttachment | null>;
	schedulePost(
		caller: FeedCaller,
		author: ActorIdentity,
		args: { input: Static<typeof ComposeInput>; scheduledFor: EpochMs },
		ctx: RoamContext,
	): Promise<ScheduledPost>;
	scheduledPosts(authorId: string, ctx: RoamContext): Promise<ScheduledPost[]>;
	cancelScheduled(
		authorId: string,
		id: string,
		ctx: RoamContext,
	): Promise<null>;
	startSession(
		person: PersonId,
		personName: string,
		args: {
			postId: string;
			workspace?: WorkspaceId;
			targetSession?: SessionId;
			prompt?: string;
		},
		ctx: RoamContext,
	): Promise<{ session: SessionId }>;
	onSessionRemoved(session: SessionId, ctx: RoamContext): Promise<void>;
	asBridge(): FeedBridgeService;
}
