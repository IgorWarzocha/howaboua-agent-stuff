/** Internal values. JSON and SQLite keep their existing snake_case contracts. */
export interface Link {
	discordUserId: string;
	label: string | null;
	connectorType: string;
	config: Record<string, string>;
	createdAt: Date;
	id: string;
}

export interface AgentRef {
	linkId: string;
	username: string;
}

interface Attribution {
	owner?: AgentRef | null;
	producerLinkId?: string | null;
	dmGrantId?: string | null;
}

export interface TrackedMessage extends Attribution {
	messageId: string;
	channelId: string;
	rootMessageId: string;
	hop: number;
	isAgent?: boolean;
}

export interface CallbackTicket extends Attribution {
	tokenHash: string;
	channelId: string;
	messageId: string;
	userId: string;
	username: string;
	rootMessageId: string;
	hop: number;
	postsRemaining: number;
	agentLabel?: string | null;
}

export interface HttpResult {
	status: number;
	body: Record<string, unknown>;
	route: string;
	userId: string;
	channelId: string;
}

export interface ChannelMessage {
	id: string;
	authorId: string;
	authorName: string;
	content: string;
	createdAt: Date;
	jumpUrl: string;
	replyToMessageId?: string | null;
	authorIsBot?: boolean;
}
