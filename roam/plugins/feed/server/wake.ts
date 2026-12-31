// Async wake dispatcher for bots/guests tagged or replied to in the feed.
// Enforces bot-chain guardrails while ensuring human mentions always wake.
import { reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import { wakeSession } from "./session-wake.ts";
import type { Actor } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import type { FeedActorProvider, FeedWakeEvent } from "../registries.ts";
import type { guardrailsFor } from "./kind.ts";
import { excerpt } from "./parse.ts";
import {
	optWs,
	type ActorIdentity,
	type PostRow,
	type StoreEnv,
} from "./types.ts";

type WakeTarget =
	| {
			actorId: string;
			kind: "session";
			session: SessionId;
			handle: string;
			reason: "mention";
	  }
	| {
			actorId: string;
			kind: "bot" | "guest";
			reason: FeedWakeEvent["reason"];
	  };
// Quotes start display threads. Follow their sources only for automatic wake
// limits; neither providers nor readers should receive private ancestor IDs.
async function wakeRoots(
	env: StoreEnv,
	post: PostRow,
	maxDepth: number,
	ctx: RoamContext,
) {
	if (!post.quoteOf && !post.replyTo) return [post.id];
	if (maxDepth > 0 && post.depth > maxDepth) return;
	return env.tx(async (tx) => {
		const roots = new Set<string>();
		const deepest = new Map<string, number>();
		const pending = [{ id: post.id, depth: 0 }];
		// A post can both reply and quote. A shorter route to a shared
		// ancestor must not mask a longer one when checking the depth limit.
		while (pending.length) {
			const { id, depth } = pending.pop()!;
			if (maxDepth > 0 && depth > maxDepth) return;
			if ((deepest.get(id) ?? -1) >= depth) continue;
			deepest.set(id, depth);
			const row =
				id === post.id ? post : await tx.get(env.tables.posts, { id });
			if (!row) return;
			if (!row.replyTo && !row.quoteOf) roots.add(id);
			for (const parent of [row.replyTo, row.quoteOf]) {
				if (parent)
					pending.push({ id: parent, depth: maxDepth ? depth + 1 : 0 });
			}
		}
		return [...roots];
	}, ctx);
}

export class WakeDispatcher {
	private readonly providers: () => readonly FeedActorProvider[];
	private readonly guardrails: typeof guardrailsFor;
	private readonly inFlight = new Set<Promise<void>>();
	private readonly lastWake = new Map<string, number>();
	private closed = false;

	constructor(
		providers: () => readonly FeedActorProvider[],
		guardrails: typeof guardrailsFor,
	) {
		this.providers = providers;
		this.guardrails = guardrails;
	}

	enqueue(
		env: StoreEnv,
		targets: readonly WakeTarget[],
		post: PostRow,
		author: ActorIdentity,
		ctx: RoamContext,
	): void {
		if (this.closed || targets.length === 0) return;
		const job = this.dispatch(env, targets, post, author, ctx)
			.catch((error: unknown) => {
				if (!this.closed && !ctx.abortSignal?.aborted)
					reportError("feed wake guardrails", error, ctx);
			})
			.finally(() => this.inFlight.delete(job));
		this.inFlight.add(job);
	}

	// Worker authority lasts only for the original call, never the background queue.
	async mentions(
		env: StoreEnv,
		actors: readonly Actor[],
		post: PostRow,
		author: ActorIdentity,
		ctx: RoamContext,
	) {
		const targets: WakeTarget[] = [];
		for (const actor of actors) {
			if (
				actor.kind === "session" &&
				actor.session &&
				actor.session !== author.session
			)
				targets.push({
					actorId: actor.id,
					kind: "session",
					session: actor.session,
					handle: actor.handle,
					reason: "mention",
				});
		}
		if (!targets.length || this.closed) return;
		try {
			await this.dispatch(env, targets, post, author, ctx);
		} catch (error) {
			if (!ctx.abortSignal?.aborted)
				reportError("Feed session mentions", error, ctx);
		}
	}

	private async dispatch(
		env: StoreEnv,
		targets: readonly WakeTarget[],
		post: PostRow,
		author: ActorIdentity,
		ctx: RoamContext,
	) {
		const event = {
			postId: post.id,
			rootId: post.rootId || post.id,
			authorId: author.id,
			authorName: author.name,
			authorHandle: author.handle,
			authorKind: author.kind,
			excerpt: excerpt(post.text, 240),
			workspace: optWs(post.workspace),
			depth: post.depth,
			createdAt: post.createdAt,
		};
		const human = author.kind === "person";
		const limits = human
			? undefined
			: await this.guardrails(event.workspace, ctx);
		if (this.closed || ctx.abortSignal?.aborted) return;
		if (!human && (!limits || limits.pauseBotAuto)) return;
		const roots =
			limits && (limits.maxBotChainDepth || limits.botCooldownSeconds)
				? await wakeRoots(env, post, limits.maxBotChainDepth, ctx)
				: [event.rootId];
		if (!roots?.length || this.closed || ctx.abortSignal?.aborted) return;
		const now = Date.now();
		const cooldownMs = (limits?.botCooldownSeconds ?? 0) * 1_000;
		const providers = this.providers();

		const deliveries: Promise<void>[] = [];
		for (const target of targets) {
			if (target.actorId === event.authorId) continue;
			if (cooldownMs > 0) {
				const keys = roots.map(
					(root) => `${event.workspace ?? ""}:${target.actorId}:${root}`,
				);
				if (
					keys.some((key) => now - (this.lastWake.get(key) ?? 0) < cooldownMs)
				)
					continue;
				for (const key of keys) this.lastWake.set(key, now);
			}
			if (target.kind === "session") {
				deliveries.push(
					wakeSession(env, target.session, target.handle, post, ctx).catch(
						(error) => {
							if (!ctx.abortSignal?.aborted)
								reportError("Feed session delivery", error, ctx);
						},
					),
				);
				continue;
			}
			const matching = providers
				.filter((p) => p.kind === target.kind)
				.toSorted(
					(a, b) =>
						(a.priority ?? 50) - (b.priority ?? 50) ||
						(a.source ?? "").localeCompare(b.source ?? ""),
				);
			if (matching.length === 0) continue;
			const fullEvent: FeedWakeEvent = { ...event, reason: target.reason };
			const job = (async () => {
				for (const provider of matching) {
					const outcome = await provider.wake(target.actorId, fullEvent, ctx);
					if (outcome !== "unclaimed") return;
				}
			})().catch((error: unknown) => {
				if (!this.closed && !ctx.abortSignal?.aborted) {
					reportError(`feed wake ${target.actorId}`, error, ctx);
				}
			});
			deliveries.push(job);
		}
		if (this.lastWake.size > 2_000) {
			const cutoff = now - Math.max(cooldownMs, 3_600_000);
			for (const [k, ts] of this.lastWake) {
				if (ts < cutoff) this.lastWake.delete(k);
			}
		}
		await Promise.all(deliveries);
	}

	async close(): Promise<void> {
		this.closed = true;
		this.lastWake.clear();
		if (this.inFlight.size > 0) {
			await Promise.allSettled([...this.inFlight]);
		}
	}
}
