import type { Context } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { Hub, type Line, type Tag } from "./contract.ts";
import type { RoamContext } from "./plugin.ts";

type Call = <T>(
	call: (ctx: RoamContext) => Promise<T>,
	context: Context,
) => Promise<T>;

/** The server's side of guests, called from a session's worker. */
const over = (call: Call) => ({
	here: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).here({}, ctx), context),
	heard: (
		news: { lines: Line[]; tags: Tag[]; settled: boolean },
		context: Context,
	) => call(async (ctx) => (await ctx.get(Hub, {})).heard(news, ctx), context),
	status: (context: Context) =>
		call(async (ctx) => (await ctx.get(Hub, {})).status({}, ctx), context),
});
export type HubCalls = ReturnType<typeof over>;

/** Inside a turn. */
export const turnHub = over(
	(call, context) => chord(call as never, context) as never,
);
/** Beside the turns, as long as `ctx` lives. */
export const hubIn = (ctx: RoamContext) => over((call) => call(ctx));
