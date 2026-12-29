type DiscordActivityDisposition =
	| "ambient"
	| "paused"
	| "queued"
	| "full"
	| "blocked"
	| "active"
	| "handled"
	| "replied"
	| "deleted";

export interface DiscordActivityEvent {
	id: string;
	channelId: string;
	channelLabel: string;
	senderName: string;
	body: string;
	occurredAt: number;
	disposition: DiscordActivityDisposition;
}
