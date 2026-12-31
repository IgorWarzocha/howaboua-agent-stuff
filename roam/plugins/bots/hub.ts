import type { Context } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	Hub,
	type JobChange,
	type Line,
	type Tag,
	type TurnKind,
} from "./contract.ts";
import type { RoamContext } from "./plugin.ts";

type Call = <T>(
	call: (ctx: RoamContext) => Promise<T>,
	context: Context,
) => Promise<T>;

/** The server's side of bots, called from a session's worker. */
const over = (call: Call) => ({
	here: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).here({}, ctx), context),
	bots: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).bots({}, ctx), context),
	directMessage: (
		args: { to: string; message: string; replyTo?: string },
		context: Context,
	) =>
		call(
			async (ctx) => (await ctx.get(Hub, {})).directMessage(args, ctx),
			context,
		),
	heard: (
		news: { lines: Line[]; tags: Tag[]; settled: boolean },
		context: Context,
	) => call(async (ctx) => (await ctx.get(Hub, {})).heard(news, ctx), context),
	answered: (
		answer: { request: string; text: string; failed: boolean },
		context: Context,
	) =>
		call(
			async (ctx) => (await ctx.get(Hub, {})).answered(answer, ctx),
			context,
		),
	people: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).people({}, ctx), context),
	read: (from: { chat?: string; before?: number }, context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).read(from, ctx), context),
	pet: (
		part: { data: string; first: boolean; last: boolean },
		context: Context,
	) => call(async (ctx) => (await ctx.get(Hub, {})).pet(part, ctx), context),
	jobs: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).jobs({}, ctx), context),
	takeJob: (job: { title: string; note: string }, context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).takeJob(job, ctx), context),
	changeJob: (change: JobChange, context: Context) =>
		call(
			async (ctx) => (await ctx.get(Hub, {})).changeJob(change, ctx),
			context,
		),
	turnEnded: (
		end: {
			run: number;
			how: "answered" | "stopped" | "failed";
			queued: boolean;
			moved: boolean;
			error: string;
			kind: TurnKind;
			said: boolean;
		},
		context: Context,
	) =>
		call(async (ctx) => (await ctx.get(Hub, {})).turnEnded(end, ctx), context),
	suggest: (idea: { name: string; why: string }, context: Context) =>
		call(
			async (ctx) =>
				(await ctx.get(Hub, {})).suggest({ ...idea, about: "" }, ctx),
			context,
		),
	leave: (chat: string, context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).leave({ chat }, ctx), context),
});
export type HubCalls = ReturnType<typeof over>;

/** Inside a turn: tools, hooks and prompt sections. */
export const turnHub = over(
	(call, context) => chord(call as never, context) as never,
);
/** Beside the turns, as long as `ctx` lives. */
export const hubIn = (ctx: RoamContext) => over((call) => call(ctx));
