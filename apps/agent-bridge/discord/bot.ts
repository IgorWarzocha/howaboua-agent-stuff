import { Events, type Client, type Message } from "discord.js";
import type { CallbackStore } from "./callbacks.ts";
import type { ConnectorCatalog } from "./connectors/catalog.ts";
import type { DirectMessages } from "./direct.ts";
import {
	fullConversation,
	mayReadHistory,
	messageRecord,
	recentHistory,
	replyAncestors,
	replyReference,
} from "./discord-context.ts";
import { reactHandoff } from "./discord-sink.ts";
import { FollowupBatches } from "./followups.ts";
import { decideForward } from "./hops.ts";
import { mentionsBot } from "./mentions.ts";
import type { RateLimiter } from "./rate-limit.ts";
import type { Registry } from "./registry.ts";
import { isGatewayPost } from "./replies.ts";
import {
	deliverMention,
	planWake,
	type MentionOutcome,
	type OpenCallbacks,
	type Wake,
} from "./routing.ts";
import type { Settings } from "./settings.ts";
import { standaloneHistory } from "./burst.ts";
import type { TrackedMessage } from "./types.ts";

interface Services {
	matchWakeWords(
		authorId: string,
		channelId: string,
		content: string,
	): string | null;
	settings: Settings;
	registry: Registry;
	limiter: RateLimiter;
	connectors: ConnectorCatalog;
	callbacks: CallbackStore;
	direct: DirectMessages | null;
}

export function installListener(
	client: Client,
	services: Services,
): () => Promise<void> {
	const { settings, registry, callbacks, direct } = services;
	const allowlist = new Set(settings.botAllowlist);
	const pending = new Set<Promise<void>>();
	const batches = new FollowupBatches((wake, messages) =>
		run(deliver(services, wake, messages)),
	);
	let closing = false;

	function run(work: Promise<void>) {
		const task = work.catch((error) => {
			console.error(
				"message handling failed error=%s",
				error instanceof Error ? error.name : "unknown",
			);
		});
		pending.add(task);
		void task.then(() => pending.delete(task));
	}

	async function handle(message: Message) {
		const botId = client.user?.id;
		if (!botId || closing) return;
		if (!message.inGuild()) {
			const wake = direct?.nativeReply(message);
			if (wake) await deliver(services, wake, [message]);
			return;
		}
		const { author, channelId, content } = message;
		// The resident bot can quote tags in an agent post, even when allowlisted.
		if (
			settings.durableBridge?.room === channelId &&
			author.bot &&
			isGatewayPost(content)
		)
			return;
		// Discord's mentions collection also includes implicit reply pings.
		const tagged = mentionsBot(content, botId);
		const human = !author.bot && message.webhookId == null;
		const reference = replyReference(message);
		let parent = reference ? callbacks.tracked(reference, channelId) : null;
		const phraseLinkId =
			!tagged && human && !parent?.owner
				? services.matchWakeWords(author.id, channelId, content)
				: null;
		if (!tagged && !phraseLinkId && !(human && parent?.owner)) return;
		if (
			(tagged || phraseLinkId) &&
			human &&
			!parent?.owner &&
			mayReadHistory(message)
		) {
			try {
				parent = (await requestLineage(message, callbacks, registry)) ?? parent;
			} catch {
				console.warn("reply ancestry unavailable channel=%s", channelId);
				return reactHandoff(message, false);
			}
			if (closing) return;
		}
		const decision = decideForward({
			authorId: author.id,
			authorIsBot: author.bot,
			isWebhook: message.webhookId != null,
			bridgeUserId: botId,
			allowlist,
			parent,
			triggerMessageId: message.id,
			maxHops: settings.maxHops,
		});
		if (!decision.forward) {
			if (decision.reason === "hop_limit") {
				console.info("mention stopped user=%s reason=hop_limit", author.id);
				await reactHandoff(message, false);
			}
			return;
		}
		const { rootId, hop } = decision;
		const wake = planWake(registry, messageRecord(message), {
			botId,
			tagged,
			phraseLinkId,
			human,
			parent,
			rootId,
			hop,
			producerDisplayName: author.displayName,
		});
		if (
			!callbacks.track({
				messageId: message.id,
				channelId,
				rootMessageId: rootId,
				hop,
				owner: wake && "owner" in wake ? wake.owner : parent?.owner,
			})
		)
			return;
		if (!wake) return;
		if ("handoff" in wake) {
			console.info(
				"mention user=%s handoff=none detail=%s",
				author.id,
				wake.summary,
			);
			await reactHandoff(message, false);
		} else if (wake.coalesce) {
			batches.add(wake, message);
		} else {
			await deliver(services, wake, [message]);
		}
	}

	const listen = (message: Message) => run(handle(message));
	client.on(Events.MessageCreate, listen);
	return async () => {
		closing = true;
		client.off(Events.MessageCreate, listen);
		batches.close();
		await Promise.all(pending);
	};
}

async function requestLineage(
	message: Message,
	callbacks: CallbackStore,
	registry: Registry,
): Promise<TrackedMessage | null> {
	for await (const { id } of replyAncestors(message)) {
		const tracked = callbacks.tracked(id, message.channelId);
		if (tracked?.owner) return tracked;
	}
	if (message.channel.isThread()) {
		const tracked = callbacks.threadOwner(message.channelId, message.id);
		if (tracked?.owner && registry.findLink(tracked.owner.linkId))
			return tracked;
	}
	return null;
}

async function deliver(services: Services, wake: Wake, messages: Message[]) {
	const { registry, connectors, limiter } = services;
	let outcome: MentionOutcome;
	let accepted: Message[] = [];
	try {
		const link = registry.findLink(wake.producer.linkId);
		if (!link || !connectors.has(link.connectorType)) {
			outcome = {
				summary: "The selected link is no longer available.",
				handoff: "none",
			};
		} else {
			const admitted = new Map<string, boolean>();
			accepted = messages.filter(({ author }) => {
				if (!admitted.has(author.id))
					admitted.set(author.id, limiter.allow(author.id));
				return admitted.get(author.id);
			});
			outcome = accepted.length
				? await dispatch(services, wake, accepted)
				: { summary: limiter.denialMessage(), handoff: "none" };
		}
	} catch (error) {
		console.error(
			"mention delivery failed error=%s",
			error instanceof Error ? error.name : "unknown",
		);
		accepted = [];
		outcome = { summary: "Delivery failed.", handoff: "failed" };
	}
	const sent = new Set(outcome.handoff === "sent" ? accepted : []);
	for (const message of messages)
		await reactHandoff(message, sent.has(message));
	console.info(
		"mention user=%s handoff=%s detail=%s accepted=%d total=%d",
		messages[0].author.id,
		outcome.handoff,
		outcome.summary,
		accepted.length,
		messages.length,
	);
}

function openCallbacks({
	callbacks,
	settings,
}: Services): OpenCallbacks | null {
	if (!settings.callbackBaseUrl) return null;
	return {
		store: callbacks,
		baseUrl: settings.callbackBaseUrl,
		ttlHours: settings.callbackTtlHours,
		maxPosts: settings.callbackMaxPosts,
		textLimit: settings.callbackTextLimit,
	};
}

async function dispatch(
	services: Services,
	wake: Wake,
	messages: Message[],
): Promise<MentionOutcome> {
	const { direct, registry, connectors, settings, callbacks } = services;
	const message = messages[0];
	const botId = message.client.user.id;
	if (!message.inGuild()) {
		if (!direct || messages.length !== 1)
			return { summary: "DM delivery unavailable.", handoff: "none" };
		return direct.deliverReply(message, wake, botId, openCallbacks(services));
	}
	const { channel, channelId } = message;
	const [trigger, ...followups] = messages.map(messageRecord);
	const windowMs = settings.burstWindowSeconds * 1000;
	let history;
	if (channel.isThread() || trigger.replyToMessageId) {
		if (!messages.every(mayReadHistory)) {
			return {
				summary: "Discord thread history is not readable by the requester.",
				handoff: "none",
			};
		}
		const known = !channel.isThread()
			? callbacks.chainMessageIds(channelId, wake.rootId)
			: new Set<string>();
		const conversation = await fullConversation(messages, wake.rootId, known);
		history = {
			conversation,
			parent:
				conversation.find((item) => item.id === trigger.replyToMessageId) ??
				null,
			burst: [],
			tail: [],
		};
	} else {
		const prior = await recentHistory(message, windowMs + 60_000);
		history = standaloneHistory(
			prior,
			trigger,
			windowMs,
			settings.burstGapSeconds * 1000,
			settings.channelTailCount,
		);
	}
	return deliverMention(
		{
			botId,
			channelId,
			channelName: channel.name.trim() || "dm",
			trigger,
			followups,
			...history,
		},
		wake,
		registry,
		connectors,
		openCallbacks(services),
	);
}
