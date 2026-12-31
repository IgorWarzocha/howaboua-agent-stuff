import {
	bool,
	EpochMs,
	evolveTable,
	int,
	str,
} from "@earendil-works/pi-roam/v1";
import { feedPlugin } from "../plugin.ts";

// Chord SQLite table columns are non-nullable: optional ids/strings use "" and optional sourceEntry uses -1.
const PostsTableV1 = feedPlugin.table("posts", {
	version: 1,
	columns: {
		id: str(),
		createdAt: EpochMs,
		workspace: str(),
		sourceSession: str(),
		sourceEntry: int(),
		authorId: str(),
		authorKind: str(),
		authorJson: str(),
		text: str(),
		replyTo: str(),
		rootId: str(),
		quoteOf: str(),
		repostOf: str(),
		mentionsJson: str(),
		tagsJson: str(),
		mediaJson: str(),
		cardJson: str(),
		pollJson: str(),
		linksJson: str(),
		depth: int(),
		deleted: bool(),
	},
	key: ["id"],
	indexes: {
		by_created: ["createdAt"],
		by_root: ["rootId", "createdAt"],
		by_reply_to: ["replyTo", "createdAt"],
		by_author: ["authorId", "createdAt"],
		by_workspace: ["workspace", "createdAt"],
	},
});

const PostsTableV2 = evolveTable(PostsTableV1, (t) =>
	t.add("mentionActorsJson", str({ default: "[]" })),
);

// Empty string identifies posts written before per-handle bindings.
const PostsTableV3 = evolveTable(PostsTableV2, (t) =>
	t.add("mentionLinksJson", str({ default: "" })),
);

export const PostsTable = evolveTable(PostsTableV3, (t) =>
	t
		.index("by_quote", ["quoteOf", "deleted", "createdAt"])
		.index("by_repost", ["repostOf", "deleted", "createdAt"]),
);

export const ReactionsTable = feedPlugin.table("reactions", {
	version: 1,
	columns: {
		key: str(),
		postId: str(),
		actorId: str(),
		emoji: str(),
		createdAt: EpochMs,
	},
	key: ["key"],
	indexes: {
		by_post: ["postId"],
		by_actor: ["actorId"],
	},
});

export const FollowsTable = feedPlugin.table("follows", {
	version: 1,
	columns: {
		key: str(),
		followerId: str(),
		followeeId: str(),
		createdAt: EpochMs,
	},
	key: ["key"],
	indexes: {
		by_follower: ["followerId"],
		by_followee: ["followeeId"],
	},
});

export const BookmarksTable = feedPlugin.table("bookmarks", {
	version: 1,
	columns: {
		key: str(),
		actorId: str(),
		postId: str(),
		createdAt: EpochMs,
	},
	key: ["key"],
	indexes: {
		by_actor: ["actorId", "createdAt"],
		by_post: ["postId"],
	},
});

export const MutesTable = feedPlugin.table("mutes", {
	version: 1,
	columns: {
		key: str(),
		actorId: str(),
		targetKind: str(),
		targetId: str(),
		createdAt: EpochMs,
	},
	key: ["key"],
	indexes: {
		by_actor: ["actorId"],
	},
});

const NotificationsTableV1 = feedPlugin.table("notifications", {
	version: 1,
	columns: {
		id: str(),
		recipientId: str(),
		kind: str(),
		actorJson: str(),
		postId: str(),
		postExcerpt: str(),
		read: bool(),
		createdAt: EpochMs,
	},
	key: ["id"],
	indexes: {
		by_recipient: ["recipientId", "createdAt"],
		by_recipient_read: ["recipientId", "read"],
	},
});

export const NotificationsTable = evolveTable(NotificationsTableV1, (t) =>
	t
		.add("readAt", int({ default: 0 }))
		.dropIndex("by_recipient_read")
		.index("by_recipient_read_at", ["recipientId", "read", "readAt"]),
);

export const PersonProfilesTable = feedPlugin.table("person-profiles", {
	version: 1,
	columns: {
		personId: str(),
		handle: str(),
		name: str(),
		bio: str(),
		updatedAt: EpochMs,
	},
	key: ["personId"],
	indexes: {
		by_handle: ["handle"],
	},
});

export const PollVotesTable = feedPlugin.table("poll-votes", {
	version: 1,
	columns: {
		key: str(),
		postId: str(),
		actorId: str(),
		optionId: str(),
		createdAt: EpochMs,
	},
	key: ["key"],
	indexes: {
		by_post: ["postId"],
		by_post_actor: ["postId", "actorId"],
	},
});

export const MediaTable = feedPlugin.table("media", {
	version: 1,
	columns: {
		id: str(),
		mime: str(),
		alt: str(),
		size: int(),
		uploaderId: str(),
		createdAt: EpochMs,
	},
	key: ["id"],
	indexes: {
		by_uploader: ["uploaderId", "createdAt"],
	},
});

// MediaTable retains the original uploader, including uploads from before this table.
export const MediaUploadsTable = feedPlugin.table("media-uploads", {
	version: 1,
	columns: { mediaId: str(), uploaderId: str(), createdAt: EpochMs },
	key: ["mediaId", "uploaderId"],
	indexes: {},
});

export const RequestDedupeTable = feedPlugin.table("request-dedupe", {
	version: 1,
	columns: {
		requestId: str(),
		postId: str(),
		createdAt: EpochMs,
	},
	key: ["requestId"],
	indexes: {
		by_created: ["createdAt"],
	},
});

const ScheduledPostsTableV1 = feedPlugin.table("scheduled-posts", {
	version: 1,
	columns: {
		id: str(),
		authorId: str(),
		authorKind: str(),
		authorJson: str(),
		callerJson: str(),
		inputJson: str(),
		scheduledFor: EpochMs,
		createdAt: EpochMs,
	},
	key: ["id"],
	indexes: {
		by_due: ["scheduledFor"],
		by_author: ["authorId", "scheduledFor"],
	},
});

export const ScheduledPostsTable = evolveTable(ScheduledPostsTableV1, (t) =>
	t.add("attempts", int({ default: 0 })),
);

export const PostEditsTable = feedPlugin.table("post-edits", {
	version: 1,
	columns: {
		postId: str(),
		editedAt: EpochMs,
	},
	key: ["postId"],
	indexes: {},
});
