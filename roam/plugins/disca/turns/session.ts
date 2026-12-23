import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AssistantEntry,
	type Conversation,
	ConversationBusy,
	type ConversationId,
	type EntryDraft,
	type EntryId,
	type EntryRecord,
	type Harness,
	InboxDoc,
	LiveDoc,
	type Submission,
	type SubmissionId,
	type Tx,
	UserEntry,
} from "@earendil-works/pi-roam/v1/worker";
import type { DiscordSessionMessage } from "../discord/contracts.ts";
import { discordContinueKey, discordWriteKey } from "./requests.ts";

const LOOK_BACK = 64;

export type DiscordTurnResult =
	| { status: "done"; answerId: EntryId; text: string }
	| { status: "unanswered" | "failed"; reason: string };

export type PrepareWake = (
	tx: Tx,
) => Promise<((submissionId: SubmissionId) => Promise<void>) | undefined>;

export function assistantText(
	entry: EntryRecord | undefined,
): string | undefined {
	if (!entry || !AssistantEntry.is(entry)) return undefined;
	const message = entry.model?.find((part) => part.role === "assistant");
	return message?.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n");
}

/** Whether the window's last message with a room came from another one. */
async function newRoom(
	tx: Tx,
	id: ConversationId,
	{ channelId, channelLabel }: DiscordSessionMessage,
) {
	if (channelLabel === undefined) return false;
	const start = (await tx.latestHeadMarker(id))?.head;
	const { items } = await tx.scanEntries(
		{
			conversationId: id,
			order: "descending",
			...(start === undefined ? {} : { minEntryId: start }),
		},
		LOOK_BACK,
	);
	const last = items.find(
		(entry) =>
			entry.kind === UserEntry.kind &&
			(entry.data as { channelLabel?: string } | undefined)?.channelLabel,
	);
	return (
		(last?.data as { channelId?: string } | undefined)?.channelId !== channelId
	);
}

function discordUserEntry(
	message: DiscordSessionMessage,
	room: boolean,
): EntryDraft {
	if (!message.id.trim() || !message.channelId.trim())
		throw new Error("Stable Discord message and channel IDs are required");
	const timestamp = Date.parse(message.receivedAt);
	if (!Number.isFinite(timestamp))
		throw new Error("A valid Discord receipt time is required");
	return {
		// Native dialogue, so recall, Roam's search and checkpoint freshness see the participant.
		kind: UserEntry.kind,
		data: {
			id: message.id,
			channelId: message.channelId,
			senderName: message.senderName,
			receivedAt: message.receivedAt,
			...(message.channelLabel === undefined
				? {}
				: { channelLabel: message.channelLabel }),
			...(message.audience === undefined ? {} : { audience: message.audience }),
			...(message.actor === undefined ? {} : { actor: message.actor }),
			...(message.actorId === undefined ? {} : { actorId: message.actorId }),
		},
		model: [
			{
				role: "user",
				content: room
					? `${message.channelLabel}\n${message.text}`
					: message.text,
				timestamp,
			},
		],
	};
}

/** Discord and the people in Roam share one conversation. Each waits for the other's turn to end. */
export function discordSession(conversation: Conversation, harness: Harness) {
	async function whenIdle<T>(
		context: Context,
		work: () => Promise<T>,
	): Promise<T> {
		for (;;) {
			await conversation.waitForIdle(context);
			try {
				return await work();
			} catch (error) {
				// Somebody in Roam wrote between the wait and the commit.
				if (!(error instanceof ConversationBusy)) throw error;
				context.abortSignal?.throwIfAborted();
			}
		}
	}
	async function requireIdle(tx: Tx) {
		if (
			(await tx.doc(LiveDoc, conversation.id)).run ||
			(await tx.doc(InboxDoc, conversation.id)).items.length
		)
			throw new ConversationBusy(conversation.id);
	}
	return {
		async record(
			message: DiscordSessionMessage,
			context: Context,
		): Promise<void> {
			const key = discordWriteKey(message.id);
			await whenIdle(context, () =>
				conversation.commit(async (tx) => {
					const prior = await tx.submissionByRequest(conversation.id, key);
					if (prior?.type === "write" && prior.status === "done") return;
					// A write during a run would leak into that turn.
					await requireIdle(tx);
					const entry = discordUserEntry(
						message,
						await newRoom(tx, conversation.id, message),
					);
					await conversation.admit(tx, {
						type: "write",
						requestId: key,
						entry,
					});
				}, context),
			);
		},

		/** Repeating a request joins the turn it started, also after a restart. */
		async continue(
			requestId: string,
			context: Context,
			prepareWake?: PrepareWake,
		): Promise<DiscordTurnResult> {
			const key = discordContinueKey(requestId);
			const id =
				(await conversation.commit(
					async (tx) =>
						(await tx.submissionByRequest(conversation.id, key))?.id,
					context,
				)) ??
				(await whenIdle(context, () =>
					conversation.commit(async (tx) => {
						const prior = await tx.submissionByRequest(conversation.id, key);
						if (prior) return prior.id;
						await requireIdle(tx);
						const cut = await prepareWake?.(tx);
						// Admission comes before transcript writes. The fresh window and the turn appear together.
						const submissionId = await conversation.admit(tx, {
							type: "continue",
							requestId: key,
						});
						await cut?.(submissionId);
						return submissionId;
					}, context),
				));
			const submission: Submission | undefined = await harness.submission(
				id,
				context,
			);
			if (!submission)
				throw new Error("The admitted Discord wake could not be rejoined");
			const settled = await submission.wait(context);
			if (settled.status === "unanswered")
				return { status: "unanswered", reason: settled.reason };
			if (settled.type !== "continue")
				return { status: "failed", reason: "invalid_continue_receipt" };
			const answer = settled.answer;
			const entry = await conversation.commit(
				(tx) => tx.entry(answer),
				context,
			);
			const text = assistantText(entry);
			if (entry === undefined || text === undefined)
				return { status: "failed", reason: "missing_assistant_answer" };
			// The answer settles before the run's last hooks. The next turn needs the conversation idle.
			if (entry.byTaskId !== undefined)
				await harness.waitForTask(entry.byTaskId, context);
			return { status: "done", answerId: answer, text };
		},
	};
}
