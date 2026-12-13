import type { CallbackStore } from "./callbacks.ts";
import type { ConnectorCatalog } from "./connectors/catalog.ts";
import { selectionKeyword } from "./mentions.ts";
import {
	buildPayload,
	type PayloadInput,
	type CallbackInstructions,
} from "./payload.ts";
import type { Registry } from "./registry.ts";
import { agentName } from "./replies.ts";
import type {
	AgentRef,
	ChannelMessage,
	Link,
	TrackedMessage,
} from "./types.ts";

interface MentionContext extends Omit<
	PayloadInput,
	"linkOwnerId" | "label" | "callback"
> {
	channelId: string;
	dmGrantId?: string;
}

export interface Wake {
	producer: AgentRef;
	owner: AgentRef;
	rootId: string;
	hop: number;
	coalesce?: boolean;
}

export interface OpenCallbacks {
	baseUrl: string;
	ttlHours: number;
	maxPosts: number;
	textLimit: number;
	store: CallbackStore;
}

export interface MentionOutcome {
	summary: string;
	handoff: "sent" | "failed" | "none";
}

interface WakeInput {
	botId: string;
	tagged: boolean;
	phraseLinkId?: string | null;
	human: boolean;
	parent: TrackedMessage | null;
	rootId: string;
	hop: number;
	producerDisplayName?: string | null;
}

export function planWake(
	registry: Registry,
	trigger: ChannelMessage,
	input: WakeInput,
): Wake | MentionOutcome | null {
	const { parent, rootId, hop } = input;
	const owner = parent?.owner;
	if (!input.tagged && !input.phraseLinkId) {
		return input.human && parent?.isAgent && owner
			? { producer: owner, owner, rootId, hop, coalesce: true }
			: null;
	}

	// Never fall back to a default if the phrase's link changed while fetching history.
	const links = registry.listLinks(trigger.authorId);
	const phraseLink = links.find((item) => item.id === input.phraseLinkId);
	if (input.phraseLinkId && !phraseLink) return null;
	if (!links.length)
		return {
			summary: "You have not connected an agent. Use `/connect`.",
			handoff: "none",
		};
	const keyword = selectionKeyword(trigger.content, input.botId);
	const link =
		phraseLink ??
		links.find((item) => item.label === keyword) ??
		links.find((item) => item.label === null);
	if (!link) {
		return {
			summary:
				"No matching label or default link. Use `/connect` to save a default.",
			handoff: "none",
		};
	}
	const username =
		agentName(input.producerDisplayName, trigger.authorName) ??
		trigger.authorName;
	const producer = { linkId: link.id, username };
	return { producer, owner: owner ?? producer, rootId, hop };
}

export async function deliverMention(
	ctx: MentionContext,
	wake: Wake,
	registry: Registry,
	connectors: ConnectorCatalog,
	callbacks: OpenCallbacks | null,
): Promise<MentionOutcome> {
	// Never resolve the label again: it may now point to a different agent.
	const link = registry.findLink(wake.producer.linkId);
	if (!link)
		return {
			summary: "The selected link was changed or removed.",
			handoff: "none",
		};
	const connector = connectors.get(link.connectorType);
	if (!connector) {
		return {
			summary: `The \`${link.connectorType}\` connector is not available.`,
			handoff: "none",
		};
	}

	const payload = buildPayload({
		...ctx,
		linkOwnerId: link.discordUserId,
		label: link.label,
		callback:
			connector.supportsCallback && callbacks
				? issueCallback(ctx, wake, callbacks, link)
				: null,
	});
	const result = await connector.deliver(payload, link.config);
	return { summary: result.summary, handoff: result.ok ? "sent" : "failed" };
}

function issueCallback(
	ctx: MentionContext,
	wake: Wake,
	callbacks: OpenCallbacks,
	link: Link,
): CallbackInstructions | null {
	if (!/^\d+$/.test(ctx.channelId) || !/^\d+$/.test(ctx.trigger.id))
		return null;
	const { store, ttlHours, maxPosts, textLimit } = callbacks;
	const { token, expiresAt } = store.issue({
		channelId: ctx.channelId,
		messageId: ctx.trigger.id,
		userId: ctx.trigger.authorId,
		username: wake.producer.username,
		rootMessageId: wake.rootId,
		hop: wake.hop,
		maxPosts,
		ttlHours,
		owner: wake.owner,
		producerLinkId: wake.producer.linkId,
		agentLabel: link.label || link.connectorType,
		dmGrantId: ctx.dmGrantId ?? null,
	});
	const base = callbacks.baseUrl.replace(/\/+$/, "");
	return {
		replyUrl: `${base}/reply/${token}`,
		reactUrl: `${base}/react/${token}`,
		expiresAt,
		maxPosts,
		textLimit,
	};
}
