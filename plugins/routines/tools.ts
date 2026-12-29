import {
	agentTool,
	arr,
	bool,
	type Context,
	described,
	nul,
	obj,
	opt,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	OwnRoutines,
	type Routine,
	RoutinesKind,
	saveConflict,
} from "./contract.ts";
import type { runInSession } from "./run/in-session.ts";
import { isEventSchedule, parseSchedule, settle } from "./schedule.ts";
import {
	FEED,
	IN_CHAT,
	LIST,
	PAUSE,
	PROMPT,
	REMOVE,
	RESUME,
	RUN,
	SAVE,
	SCHEDULE,
	SCRIPT,
	SUGGEST,
	ZONE,
} from "./tool-copy.ts";

const WORDS_ONLY_MS = 15 * 60_000;

type RunNow = (
	job: Parameters<typeof runInSession>[2],
	context: Context,
) => ReturnType<typeof runInSession>;

const name = (verb: string) => agentTool(RoutinesKind.name, verb);
export const SAVE_TOOL = name("save");
const Name = str({ min: 1, max: 80 });
const row = {
	name: str(),
	schedule: str(),
	next: str(),
	last: str(),
	feed: opt(bool()),
};
const Shown = obj(row);
const Whole = obj({
	...row,
	script: str(),
	prompt: str(),
	memory: str(),
	runs: arr(str()),
});
const MAX_LAST = 160;

function shown(routine: Routine) {
	const { recent, paused, nextAt, zone, schedule, state } = routine;
	const [last] = recent;
	return {
		name: routine.name,
		schedule: `${schedule} (${zone})`,
		next:
			state !== "on"
				? state
				: paused
					? "paused"
					: nextAt === 0
						? isEventSchedule(schedule)
							? "on event"
							: "done"
						: localTime(nextAt, zone),
		last: last
			? `${new Date(last.at).toISOString()} ${last.ending} ${last.text.slice(0, MAX_LAST)}`.trim()
			: "never",
		...(routine.feed ? { feed: true } : {}),
	};
}

const fields = {
	name: Name,
	schedule: described(str({ min: 1, max: 80 }), SCHEDULE),
	script: opt(described(str({ min: 1, max: 50_000 }), SCRIPT)),
	prompt: opt(described(str({ min: 1, max: 20_000 }), PROMPT)),
	in_chat: opt(described(bool(), IN_CHAT)),
	feed: opt(described(bool(), FEED)),
	suggest: opt(described(str({ min: 1, max: 300 }), SUGGEST)),
	zone: opt(described(str(), ZONE)),
};
type Given = {
	name: string;
	schedule: string;
	script?: string | undefined;
	prompt?: string | undefined;
	zone?: string | undefined;
	in_chat?: boolean | undefined;
	feed?: boolean | undefined;
	suggest?: string | undefined;
};

/** Checks what the agent wrote and runs the script once. A routine without one has nothing to try. */
async function tried(given: Given, runNow: RunNow, context: Context) {
	const { name, script = "", prompt = "" } = given;
	const { in_chat: inChat = false, feed = false, suggest: why = "" } = given;
	const zone = given.zone ?? Temporal.Now.timeZoneId();
	const schedule = settle(given.schedule, zone, Date.now());
	const when = parseSchedule(schedule, zone);
	if (!script && !prompt) throw new Error("script, prompt or both required");
	if (!script && when.kind === "every" && when.ms < WORDS_ONLY_MS)
		throw new Error(
			"Prompt without script: every 15m at most. Add a script that decides when you start",
		);
	const routines = await chord(
		async (ctx) => (await ctx.get(OwnRoutines, {})).list({}, ctx),
		context,
	);
	const old = routines.find((routine) => routine.name === name);
	const conflict = saveConflict(old?.state, !!why);
	if (conflict) throw new Error(conflict);
	const memory = old?.memory ?? "{}";
	const draft = {
		name,
		schedule,
		script,
		prompt,
		zone,
		memory,
		inChat,
		...(feed ? { feed: true } : {}),
		why,
	};
	if (!script)
		return {
			draft: { ...draft, tool: "codemode" as const, conversation: 0 },
			first: "",
		};
	const { run, tool, conversation } = await runNow(
		{
			script,
			memory,
			...(old?.conversation ? { conversation: old.conversation } : {}),
		},
		context,
	);
	const { ending } = run;
	if (ending.kind === "failed")
		throw new Error(`Not saved, script failed:\n${ending.error}`);
	const text = ending.kind === "quiet" ? "" : ending.text;
	if (run.done && when.kind !== "once")
		throw new Error(
			`Not saved, the script is already done on its first run:\n${text || "nothing to report"}`,
		);
	const said = { at: now(), ending: ending.kind, text };
	return {
		draft: {
			...draft,
			memory: run.memory ?? memory,
			tool,
			conversation,
			said,
		},
		first: `. First run: ${ending.kind}${text && `, not shown to the user:\n${text}`}`,
	};
}

/** With its zone, so nobody takes it for another. */
const localTime = (at: number, zone: string) =>
	`${Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone).toString({ smallestUnit: "minute", offset: "never", timeZoneName: "never" })} ${zone}`;

export function routineTools(runNow: RunNow) {
	const save = defineTool({
		name: SAVE_TOOL,
		description: SAVE,
		parameters: obj(fields),
		structuredOutputSchema: str(),
		scope: "main",
		async execute(args, _api, context) {
			const { draft, first } = await tried(args, runNow, context);
			const saved = await chord(
				async (ctx) => (await ctx.get(OwnRoutines, {})).save(draft, ctx),
				context,
			);
			return answered(
				args.suggest
					? `In the user's Inbox, starts on their yes${first}`
					: `Saved. Next run: ${shown(saved).next}${first}`,
			);
		},
	});
	const list = defineTool({
		name: name("list"),
		description: LIST,
		parameters: obj({ name: opt(Name) }),
		structuredOutputSchema: union([arr(Shown), Whole]),
		replay: "safe",
		scope: "main",
		execute: async (args, _api, context) => {
			const all = await chord(
				async (ctx) => (await ctx.get(OwnRoutines, {})).list({}, ctx),
				context,
			);
			if (args.name === undefined) return answered(all.map(shown));
			const one = all.find((routine) => routine.name === args.name);
			if (!one) throw new Error(`No routine called "${args.name}"`);
			const { script, prompt, memory, recent } = one;
			return answered({
				...shown(one),
				script,
				prompt,
				memory,
				runs: recent.map(({ at, ending, text }) =>
					`${new Date(at).toISOString()} ${ending} ${text}`.trim(),
				),
			});
		},
	});
	const act = (verb: "pause" | "resume" | "run", description: string) =>
		defineTool({
			name: name(verb),
			description,
			parameters: obj({ name: Name }),
			structuredOutputSchema: Shown,
			scope: "main",
			execute: async (args, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const own = await ctx.get(OwnRoutines, {});
						return shown(await own[verb](args, ctx));
					}, context),
				),
		});
	const remove = defineTool({
		name: name("remove"),
		description: REMOVE,
		parameters: obj({ name: Name }),
		structuredOutputSchema: nul(),
		scope: "main",
		execute: async (args, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await ctx.get(OwnRoutines, {})).remove(args, ctx),
					context,
				),
			),
	});
	return [
		save,
		list,
		act("pause", PAUSE),
		act("resume", RESUME),
		act("run", RUN),
		remove,
	];
}

const now = () => Date.now() as Routine["nextAt"];
