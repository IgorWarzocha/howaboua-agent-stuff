import type { JsonValue } from "@earendil-works/pi-roam/v1";

export type JsonObject = { [key: string]: JsonValue };

export interface DiscordMessageHandle {
	channelId: string;
	messageId: string;
}

/** Local clock evidence for one quiet spell in the main conversation. */
export interface DiscordNapIdle {
	spellId: string;
	idleSinceMs: number;
	observedAtMs: number;
}

/** The first real activity after a qualified gap, handed off on a claimed wake only. */
export interface DiscordNapWake extends DiscordNapIdle {
	wokeAtMs: number;
	wakingMessageIds: readonly string[];
}

/** One accepted event in a Discord channel. The event id is the replay key. */
export interface DiscordSessionMessage {
	id: string;
	channelId: string;
	channelLabel?: string;
	audience?: DiscordInboundTurn["audience"];
	actor?: DiscordInboundTurn["actor"];
	actorId?: string;
	senderName: string;
	text: string;
	receivedAt: string;
}

/** A fetched public parent post, not newly received child input. */
export type DiscordThreadSeedPost = DiscordSessionMessage & {
	authoredByAgent?: true;
};

type DiscordReply =
	| { parentId: string; truncated?: true }
	| { missing: "unavailable" | "deleted" | "inaccessible" | "truncated" };

export interface DiscordContextLine {
	reply?: DiscordReply | undefined;
	files?: { name: string; localPath?: string | undefined }[];
	messageId: string;
	senderName: string;
	body: string;
	kind: "recent" | "reply";
}

interface DiscordAttachment {
	name: string;
	contentType: string;
	size: number;
	localPath: string | undefined;
}

export interface DiscordInboundTurn {
	reply?: DiscordReply | undefined;
	id: string;
	cause: "ambient" | "directed";
	wakeReason?: "addressed" | "topic";
	audience: "room" | "dm";
	actor: "owner" | "participant" | "sibling";
	actorId?: string | undefined;
	channelId: string;
	channelLabel: string;
	senderName: string;
	sourceMessageId: string;
	replyToMessageId: string;
	body: string;
	/** Owner's own DM text before previews, humanized mentions or file notices. */
	ownerDmText?: string;
	interactionPrompt?: string;
	receivedAt: string;
	context: DiscordContextLine[];
	attachments: DiscordAttachment[];
	handles: Readonly<Record<string, DiscordMessageHandle>>;
}

export type DiscordPendingMessageEdit = Pick<
	DiscordInboundTurn,
	"body" | "attachments" | "ownerDmText"
> & { siblingName?: string | undefined };
