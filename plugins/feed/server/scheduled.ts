// Scheduled Feed posts: persisted queue + due-time publisher.
import {
	type EpochMs,
	epochNow,
	epochOf,
	eq,
	invalid,
	isChordError,
	lte,
	query,
	reportError,
	type Static,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { ComposeInput, ScheduledPost } from "../contract.ts";
import { trimPostText } from "../mention-text.ts";
import type { RoamContext } from "../plugin.ts";
import { AccessChecker, type FeedCaller } from "./access.ts";
import { requireAttachmentAccess } from "./media-access.ts";
import { requirePublishAccess } from "./publishing-access.ts";
import { composePost } from "./mutations.ts";
import { ScheduledPostsTable } from "./tables.ts";
import { type ActorIdentity, optWs, safeJson, type StoreEnv } from "./types.ts";

const MIN_LEAD_MS = 15_000;
const MAX_LEAD_MS = 365 * 24 * 60 * 60_000;
const MAX_SCHEDULED_PER_AUTHOR = 20;
const MAX_PUBLISH_ATTEMPTS = 8;
const INITIAL_RETRY_MS = 30_000;
const MAX_RETRY_MS = 60 * 60_000;

function isPermanentPublishError(error: unknown): boolean {
	return (
		isChordError(error, "invalid") ||
		isChordError(error, "forbidden") ||
		isChordError(error, "gone") ||
		isChordError(error, "too_large")
	);
}

function retryDelayMs(attempt: number): number {
	return Math.min(
		INITIAL_RETRY_MS * 2 ** Math.max(0, attempt - 1),
		MAX_RETRY_MS,
	);
}

function toScheduledSummary(row: {
	readonly id: string;
	readonly scheduledFor: EpochMs;
	readonly createdAt: EpochMs;
	readonly inputJson: string;
}): ScheduledPost {
	const input = safeJson<Static<typeof ComposeInput>>(row.inputJson, {
		text: "",
	});
	return {
		id: row.id,
		scheduledFor: row.scheduledFor,
		createdAt: row.createdAt,
		text: input.text ?? "",
		workspace: input.workspace ?? null,
		mediaCount: input.media?.length ?? 0,
		hasPoll: Boolean(input.poll),
	};
}

export async function schedulePost(
	env: StoreEnv,
	caller: FeedCaller,
	author: ActorIdentity,
	args: {
		readonly input: Static<typeof ComposeInput>;
		readonly scheduledFor: EpochMs;
	},
	ctx: RoamContext,
): Promise<ScheduledPost> {
	const now = Date.now();
	if (args.scheduledFor < now + MIN_LEAD_MS) {
		throw invalid("args", "Pick a time in the future");
	}
	if (args.scheduledFor > now + MAX_LEAD_MS) {
		throw invalid("args", "Cannot schedule more than a year ahead");
	}
	await requirePublishAccess(env, caller, args.input, ctx);
	const access = new AccessChecker(caller, env.runtime(), ctx, {
		propagateErrors: true,
	});
	if (args.input.workspace) {
		if (!(await access.canReadWorkspace(optWs(args.input.workspace)))) {
			throw invalid("args", "You do not have access to this workspace");
		}
	}
	const text = trimPostText(args.input.text);
	const hasMedia = (args.input.media?.length ?? 0) > 0;
	const hasCard = Boolean(args.input.card);
	const hasPoll = Boolean(args.input.poll);
	if (!text && !hasMedia && !hasCard && !hasPoll && !args.input.quoteOf) {
		throw invalid("args", "Post cannot be empty");
	}

	await requireAttachmentAccess(env, caller, author.id, args.input, ctx);
	const id = uuidv7();
	const createdAt = epochNow();
	const normalizedInput: Static<typeof ComposeInput> = {
		...args.input,
		text,
	};
	const row = {
		id,
		authorId: author.id,
		authorKind: author.kind,
		authorJson: JSON.stringify(author),
		callerJson: JSON.stringify(caller),
		inputJson: JSON.stringify(normalizedInput),
		scheduledFor: args.scheduledFor,
		createdAt,
		attempts: 0,
	};
	await env.tx(async (tx) => {
		const existing = await tx.page(
			env.tables.scheduled,
			query(ScheduledPostsTable)
				.where((r) => eq(r.authorId, author.id))
				.orderBy((r) => r.scheduledFor, "asc"),
			MAX_SCHEDULED_PER_AUTHOR,
		);
		if (existing.items.length >= MAX_SCHEDULED_PER_AUTHOR) {
			throw invalid(
				"args",
				`At most ${MAX_SCHEDULED_PER_AUTHOR} scheduled posts allowed at once`,
			);
		}
		tx.put(env.tables.scheduled, row);
	}, ctx);
	return toScheduledSummary(row);
}

export async function listScheduledPosts(
	env: StoreEnv,
	authorId: string,
	ctx: RoamContext,
): Promise<ScheduledPost[]> {
	const rows = await env.tx(
		async (tx) =>
			(
				await tx.page(
					env.tables.scheduled,
					query(ScheduledPostsTable)
						.where((r) => eq(r.authorId, authorId))
						.orderBy((r) => r.scheduledFor, "asc"),
					200,
				)
			).items,
		ctx,
	);
	return rows.map(toScheduledSummary);
}

export async function cancelScheduledPost(
	env: StoreEnv,
	authorId: string,
	id: string,
	ctx: RoamContext,
): Promise<null> {
	await env.tx(async (tx) => {
		const row = await tx.get(env.tables.scheduled, { id });
		if (!row) return;
		if (row.authorId !== authorId) {
			throw invalid("args", "You can only cancel your own scheduled posts");
		}
		tx.delete(env.tables.scheduled, { id });
	}, ctx);
	return null;
}

export async function flushDueScheduledPosts(
	env: StoreEnv,
	ctx: RoamContext,
): Promise<void> {
	const now = epochOf(Date.now());
	const due = await env.tx(
		async (tx) =>
			(
				await tx.page(
					env.tables.scheduled,
					query(ScheduledPostsTable)
						.where((r) => lte(r.scheduledFor, now))
						.orderBy((r) => r.scheduledFor, "asc"),
					50,
				)
			).items,
		ctx,
	);
	for (const row of due) {
		if (ctx.abortSignal?.aborted) break;
		const author = safeJson<ActorIdentity | null>(row.authorJson, null);
		const caller = safeJson<FeedCaller | null>(row.callerJson, null);
		const input = safeJson<Static<typeof ComposeInput> | null>(
			row.inputJson,
			null,
		);
		if (!author || !caller || !input) {
			await env.tx(async (tx) => {
				tx.delete(env.tables.scheduled, { id: row.id });
			}, ctx);
			continue;
		}
		try {
			const stillDue = await env.tx(
				(tx) => tx.get(env.tables.scheduled, { id: row.id }),
				ctx,
			);
			if (!stillDue) continue;
			await composePost(
				env,
				caller,
				author,
				{
					...input,
					requestId: `scheduled:${row.id}`,
				},
				{},
				ctx,
			);
			await env.tx(async (tx) => {
				tx.delete(env.tables.scheduled, { id: row.id });
			}, ctx);
		} catch (error) {
			if (ctx.abortSignal?.aborted) break;
			reportError(`feed scheduled post ${row.id}`, error, ctx);
			const nextAttempts = row.attempts + 1;
			if (
				isPermanentPublishError(error) ||
				nextAttempts >= MAX_PUBLISH_ATTEMPTS
			) {
				await env
					.tx(async (tx) => {
						tx.delete(env.tables.scheduled, { id: row.id });
					}, ctx)
					.catch((cleanupError: unknown) => {
						reportError(
							`feed scheduled post cleanup ${row.id}`,
							cleanupError,
							ctx,
						);
					});
				continue;
			}
			// Retain retryable failures under the same stable requestId with exponential backoff.
			const retryAt = epochOf(Date.now() + retryDelayMs(nextAttempts));
			await env
				.tx(async (tx) => {
					const current = await tx.get(env.tables.scheduled, { id: row.id });
					if (!current) return;
					tx.update(
						env.tables.scheduled,
						{ id: row.id },
						{ attempts: nextAttempts, scheduledFor: retryAt },
					);
				}, ctx)
				.catch((updateError: unknown) => {
					reportError(
						`feed scheduled post retry update ${row.id}`,
						updateError,
						ctx,
					);
				});
		}
	}
}
