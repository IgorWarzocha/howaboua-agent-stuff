// A bot's side of its jobs: the tool, and the end of each turn, after which a job it still works on gets the next one.
import {
	type Context,
	described,
	obj,
	oneOf,
	opt,
	type RequestId,
	SessionRequestWrites,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	type Conversation,
	type EntryRecord,
	GenerationTask,
	hook,
	InboxDoc,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { finalAnswer } from "../chat/spoken.ts";
import {
	DirectMessage,
	FeedWake,
	FromChat,
	type Job,
	type JobChange,
	JobTurn,
	RestTime,
	type TurnKind,
	WakeUp,
} from "../contract.ts";
import type { HubCalls } from "../hub.ts";
import {
	couldNot,
	isNothing,
	JOB_ACTION,
	JOB_NOTE,
	JOB_SAYS,
	JOB_STATE,
	JOB_TELL,
	JOB_UNTIL,
	jobLine,
	JOBS,
	NEEDS_UNTIL,
	NO_JOB,
} from "../tool-copy.ts";
import { momentOf } from "./when.ts";

const LOOK_BACK = 200;
const LAST_ENDED = 5;
const over = ({ state }: Job) => state === "done" || state === "failed";
export const openJobs = (jobs: readonly Job[]) =>
	jobs.filter((job) => !over(job));

const said = (text: string) => ({
	output: [{ type: "text" as const, text }],
	structuredOutput: text,
});

export const jobsTool = (
	hub: HubCalls,
	/** Its turn can't end quietly any more. */
	mustTell: () => void,
): HarnessTool =>
	defineTool({
		name: "jobs",
		direct: true,
		scope: "main",
		description: JOBS,
		parameters: obj({
			action: described(oneOf("take", "set", "list"), JOB_ACTION),
			job: opt(described(str(), "Its id. Left out→your only open one")),
			title: opt(
				described(str({ min: 1, max: 120 }), "What they get, a few words"),
			),
			state: opt(
				described(
					oneOf("working", "sleeping", "waiting", "done", "failed"),
					JOB_STATE,
				),
			),
			says: opt(described(str({ max: 4_000 }), JOB_SAYS)),
			until: opt(described(str(), JOB_UNTIL)),
			note: opt(described(str({ max: 4_000 }), JOB_NOTE)),
		}),
		structuredOutputSchema: str(),
		async execute(args, _api, context) {
			const { action, job, title, state, says, until, note } = args;
			if (action === "list") {
				const all = await hub.jobs(context);
				const shown = [
					...openJobs(all),
					...all.filter(over).slice(-LAST_ENDED),
				];
				return said(shown.map(jobLine).join("\n") || "Nothing taken on");
			}
			if (action === "take") {
				if (!title || !note) throw new Error("take needs title and note");
				const made = await hub.takeJob({ title, note }, context);
				return said(
					`Yours: ${made.id}. After this reply you get turns for it until it's sleeping, waiting, done or failed`,
				);
			}
			const id = job ?? (await onlyOne(hub, context));
			if (state && state !== "working" && !says?.trim())
				throw new Error(`${state} needs says`);
			if (state === "sleeping" && !until) throw new Error(NEEDS_UNTIL);
			const change: JobChange = {
				id,
				...(state === undefined ? {} : { state }),
				...(says === undefined ? {} : { says }),
				...(note === undefined ? {} : { note }),
				...(until === undefined ? {} : { until: momentOf(until, Date.now()) }),
			};
			const before = await hub.changeJob(change, context);
			// They answered here instead, or the question no longer matters.
			if (before.request && state && state !== before.state)
				await takeBack(before.request, context).catch(() => {});
			// Taken on in another chat, its result is posted there.
			const tell = (state === "done" || state === "failed") && !before.from;
			if (tell) mustTell();
			return said(tell ? JOB_TELL : "Saved");
		},
	});

async function onlyOne(hub: HubCalls, context: Context) {
	const open = openJobs(await hub.jobs(context));
	if (open.length !== 1 || !open[0])
		throw new Error(`Which job? ${open.map(jobLine).join("\n") || NO_JOB}`);
	return open[0].id;
}

const takeBack = (request: string, context: Context) =>
	chord(async (ctx) => {
		const { principal } = ctx;
		if (principal?.kind !== "worker") return;
		const { session } = principal;
		const writes = await ctx.get(SessionRequestWrites, { session });
		await writes.withdraw({ request: request as RequestId }, ctx);
	}, context);

const KINDS = [
	[FromChat.kind, "chat"],
	[DirectMessage.kind, "chat"],
	[FeedWake.kind, "chat"],
	[JobTurn.kind, "job"],
	[WakeUp.kind, "woke"],
	[RestTime.kind, "rest"],
] as const;
/** News from a chat first: somebody waits there. */
const kindOf = (
	items: readonly EntryRecord[],
	isOutside: (entry: EntryRecord) => boolean,
): TurnKind =>
	KINDS.find(([kind]) => items.some((entry) => entry.kind === kind))?.[1] ??
	(items.some(isOutside) ? "chat" : "person");

/** Runs after the rest, so a fresh start comes before the job's next turn. */
export const keepsGoing = (
	conversation: (
		id: number,
		context: Context,
	) => Promise<Conversation | undefined>,
	hub: HubCalls,
	/** Whether this chat is a bot at all. */
	isBot: () => boolean,
	report: (error: unknown) => void,
	isOutside: (entry: EntryRecord) => boolean = () => false,
) =>
	hook(GenerationTask, {
		async onRunEnd(end, api, context) {
			if (!end.first || !isBot()) return;
			const own = await conversation(api.conversationId, context);
			if (!own) return;
			const { first, last } = end;
			const { items } = await own.entries(
				{
					minEntryId: first,
					...(last === undefined ? {} : { maxEntryId: last }),
					order: "ascending",
				},
				LOOK_BACK,
				undefined,
				context,
			);
			const kind = kindOf(items, isOutside);
			// Stopped or failed in somebody else's chat says nothing about its jobs.
			const how =
				end.kind === "answered" || kind === "chat"
					? "answered"
					: end.reason === "aborted"
						? "stopped"
						: "failed";
			// Somebody is next. The end of their turn comes here again.
			const queued =
				how === "answered" &&
				(await own.commit(
					async (tx) => (await tx.doc(InboxDoc, own.id)).items.length,
					context,
				)) > 0;
			const steps = items.filter(
				(entry) => entry.model?.[0]?.role === "toolResult",
			).length;
			// Ending the turn is a step too, but nothing done.
			const quietly = end.kind === "answered" && end.reason === "terminate";
			const answer =
				end.kind === "answered" && end.reason === "answer"
					? await api.entry(end.answer, context)
					: undefined;
			const text = answer && finalAnswer(answer);
			await hub
				.turnEnded(
					{
						run: first,
						how,
						queued,
						moved: kind !== "job" || steps > (quietly ? 1 : 0),
						error:
							how === "failed" && end.kind !== "answered"
								? couldNot(end.detail)
								: "",
						kind,
						said: !!text?.trim() && !isNothing(text),
					},
					context,
				)
				.catch(report);
		},
	});
