// Shared optional Layer 1 registry token for `howaboua.feed` server bridge.
import {
	type Context,
	type EpochMs,
	type PersonId,
	plugin,
	type SessionId,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";

const feed = plugin("howaboua.feed");

export type FeedMediaRef = {
	readonly id: string;
	readonly mime: string;
	readonly alt: string;
	readonly width?: number;
	readonly height?: number;
	readonly size: number;
};

export type FeedCardAttachment = {
	readonly code: string;
	readonly title?: string;
};

export type FeedPollSpec = {
	readonly question?: string;
	readonly options: {
		id: string;
		label: string;
	}[];
	readonly multi?: boolean;
	readonly durationMinutes?: number;
	readonly expiresAt?: EpochMs;
};

export type FeedLinkAttachment = {
	readonly kind: "session" | "workspace" | "document" | "url";
	readonly label: string;
	readonly workspace?: WorkspaceId;
	readonly session?: SessionId;
	readonly entry?: number;
	readonly thing?: ThingId;
	readonly url?: string;
};

export type ExternalPublishInput = {
	readonly requiredBotId?: string;
	readonly requestId: string;
	readonly authorKind: "routine" | "github" | "bot" | "guest" | "session";
	readonly authorId: string;
	readonly authorHandle?: string;
	readonly authorName: string;
	readonly authorAbout?: string;
	readonly authorFace?: string;
	readonly sourceSession?: SessionId | null;
	readonly sourceEntry?: number | null;
	readonly workspace?: WorkspaceId | null;
	readonly text: string;
	readonly replyTo?: string | null;
	readonly quoteOf?: string | null;
	readonly media?: readonly FeedMediaRef[];
	readonly card?: FeedCardAttachment | null;
	readonly poll?: FeedPollSpec | null;
	readonly links?: readonly FeedLinkAttachment[];
};

export type GuestFeedCall = {
	readonly mayWakeAgents?: boolean;
	readonly person: PersonId;
	readonly action:
		| "read"
		| "thread"
		| "search"
		| "post"
		| "reply"
		| "quote"
		| "repost"
		| "react"
		| "follow"
		| "actors"
		| "notifications"
		| "votePoll";
	readonly args: Record<string, unknown>;
};

export type FeedDigestPost = {
	readonly id: string;
	readonly createdAt: EpochMs;
	readonly author: {
		readonly id: string;
		readonly handle: string;
		readonly name: string;
	};
	readonly text: string;
	readonly replyTo: string | null;
	readonly quoteOf: string | null;
};

export type FeedDigest = {
	readonly sinceMs: number;
	readonly latestAt: EpochMs;
	readonly unreadMentions: number;
	readonly posts: readonly FeedDigestPost[];
};

export type FeedBridgeService = {
	mentionableBots?(
		person: PersonId,
		workspace: WorkspaceId | null,
		ctx: Context,
	): Promise<{ id: string; name: string; handle: string }[]>;
	publish(input: ExternalPublishInput, ctx: Context): Promise<{ id: string }>;
	asGuest(input: GuestFeedCall, ctx: Context): Promise<unknown>;
	digest(actorId: string, sinceMs: number, ctx: Context): Promise<FeedDigest>;
};

export const FeedBridge = feed.registry<
	FeedBridgeService | undefined,
	FeedBridgeService | undefined
>("bridge", { version: 1 });
