import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	CompactionTask,
	type ContextEdit,
	type Conversation,
	type ConversationId,
	defineTask,
	type EntryId,
	GenerationTask,
	type Harness,
	hook,
	LiveDoc,
	ResetEntry,
	type RunFailure,
	section,
	type TaskId,
	type TaskRuntime,
	ToolTask,
	UserEntry,
} from "@earendil-works/pi-roam/v1/worker";
import type { DiscordNapIdle, DiscordNapWake } from "../discord/contracts.ts";
import {
	HOUSEKEEPING_IDLE_MS,
	WAKE_IDLE_MS,
} from "../discord/inbox/nap-rhythm.ts";
import { ThreadMind } from "../memory/home.ts";
import { Notes, NoteText } from "../memory/notes.ts";
import { isTool } from "../tool-names.ts";
import type { PrepareWake } from "../turns/session.ts";
import {
	digest,
	journalPath,
	localTime,
	napTool,
	threadPath,
} from "./journal.ts";
import { discordlessRun } from "./run.ts";
import {
	NapEnd,
	NapInput,
	NapSpell,
	NapState,
	quiet,
	type Rest,
	WakeWindow,
	windowOf,
} from "./state.ts";

// PCC and Roam reach tools from inside a cell. The cell itself is let through, any other call in it is not.
const cells = new Set(["exec", "codemode"]);
/** A cell, its answer and one retry. */
const MAX_TURNS = 4;

type NapTaskInput = DiscordNapIdle & {
	reason?: Rest;
	previousTurns?: number;
	previousFailure?: RunFailure;
};
type Settle = { phase: "settle" };

const HOUSEKEEPING: Record<Rest | "nap", string> = {
	nap: "Private housekeeping, not a message from Discord. Use disca_nap once to save a short journal of the awake session: recent life and conversations worth carrying forward, live work, decisions, and what to pick up. Do not address the room.",
	full: "Private housekeeping, not a message from Discord. This window is full, so a fresh one opens after this. Use disca_nap once to save what you need to carry straight on: who you’re talking with and about what, live work, decisions, and what you owe people. Do not address the room.",
	thread:
		"Private housekeeping, not a message from Discord. This thread has gone quiet, so it starts fresh next time. Use disca_nap once to save what’s worth keeping: who was here, what came of it, what you promised. Your main conversation hears the first lines, so begin with the gist. Do not address the thread.",
};

const FRESH: Record<Rest, (path: string) => string> = {
	full: (path) =>
		`This is a fresh context window. You saved what matters in ${path}. Read it with remember before you answer anyone. Use recall for the rest.`,
	thread: (path) =>
		`This thread went quiet and this is a fresh context window. What you kept from it is in ${path}. Read it with remember before you answer. Use recall for the rest.`,
};

function validIdle(idle: DiscordNapIdle) {
	return (
		!!idle.spellId.trim() &&
		Number.isSafeInteger(idle.idleSinceMs) &&
		idle.idleSinceMs >= 0 &&
		Number.isSafeInteger(idle.observedAtMs) &&
		idle.observedAtMs <= 8.64e15 &&
		idle.observedAtMs >= idle.idleSinceMs
	);
}

export function createNaps(options: {
	harness(): Harness | undefined;
	timeZone(): string;
	/** The newest dreams waiting in the agent's folder. */
	dreams(): Promise<readonly string[]>;
}) {
	const harnessNow = () => {
		const harness = options.harness();
		if (!harness) throw new Error("The session is not ready");
		return harness;
	};

	/** The journal write, the settled turn and the restored settings are separate proofs. */
	async function settle(
		runtime: TaskRuntime<NapTaskInput, Settle, boolean, object>,
		input: NapTaskInput,
		context: Context,
		abort = false,
	) {
		const id = runtime.conversationId;
		const active = (await runtime.snapshot(NapState, id, context))?.active;
		if (active?.task !== runtime.taskId)
			throw new Error("Nap lost its admission");
		const harness = harnessNow();
		const submission = await harness.submission(active.input, context);
		if (!submission) throw new Error("Nap input is missing");
		if (abort) {
			const run = (await harness.snapshot(LiveDoc, id, context))?.run;
			if (run?.inputs.includes(active.input))
				await harness.abortTask(run.taskId, context);
		}
		const settled = await submission.wait(context);
		for (;;) {
			const run = (await harness.snapshot(LiveDoc, id, context))?.run;
			if (
				!run ||
				(run.first !== active.first && !run.inputs.includes(active.input))
			)
				break;
			await harness.waitForTask(run.taskId, context);
		}
		await runtime.commit(async (tx) => {
			const state = await tx.doc(NapState, id);
			const live = await tx.doc(LiveDoc, id);
			const { save } = await tx.doc(NapSpell, id, input.spellId, null);
			const mind = await tx.doc(ThreadMind, id);
			const saver = save && (await tx.task(save.task));
			const saved =
				saver?.state.status === "terminal" &&
				saver.state.outcome.status === "completed";
			const window = await windowOf(tx, id);
			// The housekeeping leaves what the agent reads. People's messages stay.
			const edits: ContextEdit[] = [];
			let cursor;
			do {
				const page = await tx.scanEntries(
					{
						conversationId: id,
						minEntryId: active.first,
						order: "ascending",
						...(live.run?.first
							? { maxEntryId: (live.run.first - 1) as EntryId }
							: {}),
					},
					64,
					cursor,
				);
				for (const entry of page.items)
					if (entry.kind !== UserEntry.kind && entry.model?.length)
						edits.push({ target: entry.id, action: "omit" });
				cursor = page.next;
			} while (cursor !== undefined);
			const agent = await tx.doc(AgentDoc, id);
			if (agent.maxTurns === MAX_TURNS) {
				if (input.previousTurns === undefined) delete agent.maxTurns;
				else agent.maxTurns = input.previousTurns;
			}
			if (!live.run) {
				if (input.previousFailure === undefined) delete live.runFailure;
				else live.runFailure = input.previousFailure;
			}
			const end = await tx.appendEntry(NapEnd, id, {
				data: { first: active.first },
				edits,
			});
			const { journal } = state;
			const armed =
				!abort &&
				settled.status === "done" &&
				saved &&
				save &&
				journal &&
				window === active.window;
			const { reason } = active;
			if (armed && reason) {
				// Nobody can have written yet, so the next message opens in the fresh window.
				if (!live.run)
					await tx.appendEntry(ResetEntry, id, {
						head: "self",
						model: [
							{
								role: "user",
								content: FRESH[reason](journal.path),
								timestamp: runtime.now(),
							},
						],
					});
				if (reason === "thread")
					mind.owed = [
						...(mind.owed ?? []),
						{
							spellId: input.spellId,
							path: journal.path,
							text: save.text ?? "",
							at: runtime.now(),
						},
					];
				delete state.journal;
			} else if (armed)
				state.armed = {
					spellId: input.spellId,
					idleSinceMs: input.idleSinceMs,
					window,
					path: journal.path,
					sha256: save.sha256,
					end: end.id,
				};
			delete state.active;
			return {
				status: "terminal",
				outcome: abort
					? { status: "aborted" }
					: { status: "completed", result: !!armed },
			} as const;
		}, context);
	}
	const task = defineTask<NapTaskInput, Settle, boolean>({
		name: "howaboua.disca.nap",
		version: 1,
		initial: () => ({ phase: "settle" }),
		phases: {
			settle: (record, runtime, context) =>
				settle(runtime, record.input, context),
		},
		abort: (record, runtime, context) =>
			settle(runtime, record.input, context, true),
	});

	const napping = section(
		"disca_nap",
		async ({ conversationId, read }, context) => {
			const state = await read.snapshot(NapState, conversationId, context);
			if (!state?.active && !state?.wake) return;
			const inputs = (await read.snapshot(LiveDoc, conversationId, context))
				?.run?.inputs;
			if (state.active && inputs?.includes(state.active.input))
				return HOUSEKEEPING[state.active.reason ?? "nap"];
			if (!state.wake || !inputs?.includes(state.wake.input)) return;
			const zone = options.timeZone();
			const woke = `You've just woken from a nap at ${localTime(state.wake.at, zone)} (${zone}). First read the private journal with remember: { "action": "read", "path": "${state.wake.path}" }. Then carry on naturally from just waking as you respond to the real Discord messages. Keep the journal private.`;
			const dreams = await options.dreams().catch(() => []);
			return dreams.length
				? `${woke} Recent dreams, newest first: ${dreams.join(", ")}. Take a look. If you find one you can't wait to share, bring it up yourself when the room feels right. Check it's safe for everyone there and you haven't already shared it. Personal dreams stay yours.`
				: woke;
		},
	);

	const hooks = [
		hook(GenerationTask, {
			async beforeRequest(_request, api, context) {
				const active = (
					await api.snapshot(NapState, api.conversationId, context)
				)?.active;
				if (
					active &&
					!discordlessRun(
						(await api.snapshot(LiveDoc, api.conversationId, context))?.run
							?.inputs,
						active.input,
					)
				)
					throw new Error("The nap has to finish before another turn");
			},
		}),
		hook(ToolTask, {
			async beforeTool(call, api, context) {
				const active = (
					await api.snapshot(NapState, api.conversationId, context)
				)?.active;
				if (
					active &&
					!isTool(call.name, "disca_nap") &&
					(call.parent || !cells.has(call.name))
				)
					return {
						block: "Only disca_nap can run during private housekeeping",
					};
				if (!active && isTool(call.name, "disca_nap"))
					return {
						block: "disca_nap is available only during private housekeeping",
					};
			},
		}),
		hook(CompactionTask, {
			async beforeCompact(_request, api, context) {
				if ((await api.snapshot(NapState, api.conversationId, context))?.active)
					return { kind: "decline" };
			},
		}),
	];

	async function finished(id: TaskId<boolean>, context: Context) {
		const { outcome } = (await harnessNow().waitForTask(id, context)).state;
		if (outcome.status !== "completed")
			throw new Error(`The nap ${outcome.status}`);
		return outcome.result;
	}

	return {
		task,
		hooks,
		section: napping,
		tool: napTool(options.timeZone),

		async settle(id: ConversationId, context: Context) {
			const active = (await harnessNow().snapshot(NapState, id, context))
				?.active;
			if (active) await finished(active.task, context);
		},

		/**
		 * Runs the private turn. `armed`: its journal was saved. After a nap it opens a fresh window with the next waking
		 * message, with a reason it already did.
		 */
		async start(
			conversation: Conversation,
			idle: DiscordNapIdle,
			context: Context,
			reason?: Rest,
		) {
			if (
				!validIdle(idle) ||
				(!reason && idle.observedAtMs - idle.idleSinceMs < HOUSEKEEPING_IDLE_MS)
			)
				throw new Error("Invalid nap idle observation");
			const id = conversation.id;
			const admitted = await conversation.commit(async (tx) => {
				const state = await tx.doc(NapState, id);
				const spell = await tx.doc(NapSpell, id, idle.spellId, null);
				if (spell.task)
					return { status: "replayed", task: spell.task } as const;
				if (state.active || !(await quiet(tx, id))) return;
				const window = await windowOf(tx, id);
				const agent = await tx.doc(AgentDoc, id);
				const failure = (await tx.doc(LiveDoc, id)).runFailure;
				const { name, channelId } = await tx.doc(ThreadMind, id);
				const input: NapTaskInput = {
					...idle,
					...(reason ? { reason } : {}),
					...(agent.maxTurns === undefined
						? {}
						: { previousTurns: agent.maxTurns }),
					...(failure === undefined ? {} : { previousFailure: { ...failure } }),
				};
				const submission = await conversation.admit(tx, {
					type: "input",
					whenBusy: "reject",
					entry: { kind: NapInput.kind },
					content: "[Private nap housekeeping]",
				});
				const first = (await tx.doc(LiveDoc, id)).run?.first;
				if (first === undefined) throw new Error("The nap was not started");
				// Stopping the turn must not stop what restores the conversation after it.
				const taskId = await tx.createTask(task, input, {
					ownership: { kind: "conversation" },
					background: true,
				});
				agent.maxTurns = MAX_TURNS;
				if (channelId)
					state.journal = { path: threadPath(name ?? "", channelId) };
				else
					state.journal ??= {
						path: journalPath(idle.observedAtMs, options.timeZone()),
					};
				delete state.armed;
				state.active = {
					task: taskId,
					input: submission,
					window,
					first,
					spellId: idle.spellId,
					...(reason ? { reason } : {}),
				};
				spell.task = taskId;
				return { status: "accepted", task: taskId } as const;
			}, context);
			if (!admitted) return { status: "skipped" } as const;
			return {
				status: admitted.status,
				armed: await finished(admitted.task, context),
			};
		},

		/** Plans the fresh window before the turn is admitted, applies it after. Any doubt keeps the old window. */
		wake:
			(id: ConversationId, wake: DiscordNapWake): PrepareWake =>
			async (tx) => {
				if (
					!validIdle(wake) ||
					!Number.isSafeInteger(wake.wokeAtMs) ||
					wake.wokeAtMs < wake.observedAtMs ||
					wake.wokeAtMs > 8.64e15 ||
					wake.wokeAtMs - wake.idleSinceMs < WAKE_IDLE_MS ||
					!wake.wakingMessageIds.length
				)
					return;
				const state = await tx.doc(NapState, id);
				const { armed } = state;
				if (
					state.active ||
					!armed ||
					armed.spellId !== wake.spellId ||
					armed.idleSinceMs !== wake.idleSinceMs ||
					armed.window !== (await windowOf(tx, id)) ||
					!(await quiet(tx, id))
				)
					return;
				if (
					!(await tx.doc(Notes, id)).files.some(
						({ path }) => path === armed.path,
					) ||
					digest((await tx.doc(NoteText, id, armed.path, null)).text) !==
						armed.sha256
				)
					return;
				const expected = new Set(wake.wakingMessageIds);
				let first: EntryId | undefined;
				let cursor;
				do {
					const page = await tx.scanEntries(
						{ conversationId: id, minEntryId: armed.end, order: "ascending" },
						64,
						cursor,
					);
					for (const entry of page.items) {
						if (
							entry.head !== undefined ||
							(entry.edits?.length && entry.id !== armed.end)
						)
							return;
						if (!entry.model?.length) continue;
						const data = entry.data as
							| { id?: unknown; channelId?: unknown }
							| undefined;
						// Anything but Discord's own messages since the nap means the old window still matters.
						if (
							entry.kind !== UserEntry.kind ||
							typeof data?.id !== "string" ||
							typeof data.channelId !== "string"
						)
							return;
						expected.delete(data.id);
						first ??= entry.id;
					}
					cursor = page.next;
				} while (cursor !== undefined);
				if (first === undefined || expected.size) return;
				const head = first;
				return async (input) => {
					await tx.appendEntry(WakeWindow, id, {
						data: { at: wake.wokeAtMs },
						head,
					});
					state.wake = { input, path: armed.path, at: wake.wokeAtMs };
					delete state.armed;
					delete state.journal;
				};
			},
	};
}
