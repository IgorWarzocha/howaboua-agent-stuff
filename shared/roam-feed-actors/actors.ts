// Shared optional Layer 1 registry tokens for `howaboua.feed`.
import {
	type Context,
	type EpochMs,
	type PersonId,
	plugin,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";

export {
	type ExternalPublishInput,
	FeedBridge,
	type FeedBridgeService,
	type FeedCardAttachment,
	type FeedDigest,
	type FeedDigestPost,
	type FeedLinkAttachment,
	type FeedMediaRef,
	type FeedPollSpec,
	type GuestFeedCall,
} from "./bridge.ts";

const feed = plugin("howaboua.feed");

export type ExternalActor = {
	readonly id: string;
	readonly kind: "bot" | "guest";
	readonly handle: string;
	readonly name: string;
	readonly about: string;
	readonly face: string;
	readonly session?: SessionId;
	readonly person?: PersonId;
	readonly workspace?: WorkspaceId;
	readonly busy?: boolean;
	readonly activeJob?: string;
	readonly connected?: boolean;
	readonly acceptsAuto?: boolean;
	readonly acceptsAgentMentions?: boolean;
	/** Capabilities contributed by this provider (e.g. `"bot"`, `"discord"`, `"guest"`). */
	readonly capabilities?: readonly string[];
};

export type FeedWakeEvent = {
	readonly reason: "mention" | "reply" | "quote";
	readonly postId: string;
	readonly rootId: string;
	readonly authorId: string;
	readonly authorName: string;
	readonly authorHandle: string;
	readonly authorKind:
		| "person"
		| "bot"
		| "guest"
		| "session"
		| "routine"
		| "github";
	readonly excerpt: string;
	readonly workspace: WorkspaceId | null;
	readonly depth: number;
	readonly createdAt: EpochMs;
};

/**
 * Wake disposition for a `FeedActorProvider`:
 * - `"queued"` / `"busy"`: handled by this provider.
 * - `"skipped"`: owned by this provider, declined by its policy (stop dispatch).
 * - `"unclaimed"`: actor is not owned by this provider (try lower-priority provider).
 */
export type FeedWakeOutcome = "queued" | "skipped" | "busy" | "unclaimed";

export type FeedActorProvider = {
	readonly kind: "bot" | "guest";
	/** Stable provider key for deterministic tie-breaking (e.g. `"bots"`, `"disca"`, `"guests"`). */
	readonly source?: string;
	/** Lower runs first for identity precedence and wake routing (`bots`/`guests`: 10, `disca`: 20). */
	readonly priority?: number;
	list(ctx: Context): Promise<readonly ExternalActor[]>;
	wake(
		actorId: string,
		event: FeedWakeEvent,
		ctx: Context,
	): Promise<FeedWakeOutcome>;
};

export const FeedActors = feed.registry<
	FeedActorProvider | undefined,
	readonly FeedActorProvider[]
>("actors", { version: 1 });

export type FeedActorFaceProps = {
	readonly actorId: string;
	readonly face: string;
	readonly name: string;
	readonly size: number;
	readonly busy?: boolean;
};

export type FeedActorFaceProvider = {
	readonly kind: "bot" | "guest";
	render(props: FeedActorFaceProps): unknown;
};

export const FeedActorFace = feed.registry<
	FeedActorFaceProvider | undefined,
	readonly FeedActorFaceProvider[]
>("actor-face", { version: 1 });
