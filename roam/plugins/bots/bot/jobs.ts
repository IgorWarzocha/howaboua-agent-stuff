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
import { drawnInput } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	type Conversation,
	GenerationTask,
	hook,
	InboxDoc,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { isNews } from "../chat/spoken.ts";
import { type Job, type JobChange, JobTurn } from "../contract.ts";
import type { HubCalls } from "../hub.ts";
import {
	couldNot,
	JOB_ACTION,
	JOB_NOTE,
	JOB_SAYS,
	JOB_STATE,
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

const said = (text: string) => ({
	output: [{ type: "text" as const, text }],
	structuredOutput: text,
});

export const jobsTool = (hub: HubCalls): HarnessTool =>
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
					...all.filter((item) => !over(item)),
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
			return said("Saved");
		},
	});

async function onlyOne(hub: HubCalls, context: Context) {
	const open = (await hub.jobs(context)).filter((item) => !over(item));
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
			// Stopped or failed in somebody else's chat says nothing about its jobs.
			const how =
				end.kind === "answered" || items.some(isNews)
					? "answered"
					: end.reason === "aborted"
						? "stopped"
						: "failed";
			if (how === "answered") {
				// Somebody is next. The end of their turn comes here again.
				const queued = await own.commit(
					async (tx) => (await tx.doc(InboxDoc, own.id)).items.length,
					context,
				);
				if (queued) return;
			}
			const forJob = items.some(
				(entry) => drawnInput(entry) && entry.kind === JobTurn.kind,
			);
			const used = items.some(
				(entry) => entry.model?.[0]?.role === "toolResult",
			);
			await hub
				.turnEnded(
					{
						run: first,
						how,
						moved: used || !forJob,
						error:
							how === "failed" && end.kind !== "answered"
								? couldNot(end.detail)
								: "",
					},
					context,
				)
				.catch(report);
		},
	});
