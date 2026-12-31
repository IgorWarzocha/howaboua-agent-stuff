import {
	contribute,
	type defineFacet,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Agent,
	type Api,
	defineExtension,
	type EntryId,
	GenerationTask,
	hook,
	LiveDoc,
	type Model,
	type SubmissionId,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type HarnessTool,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { PersistentContract } from "./contract.ts";
import {
	agentRequestedPersistent,
	persistentDoc,
	persistentMessages,
} from "./context.ts";
import { persistentSleep } from "./sleep.ts";

type Host = Parameters<Parameters<typeof defineFacet>[0]>[0];

/**
 * Persistent for one session: the selection, its instructions and the sleep
 * tool. `offers` answers for the main conversation's chosen model, `runs` for
 * the model of a request. The plugin installs the tools and the extension.
 */
export function createPersistent(
	host: Host,
	{
		contract: { id, Mode, Reminder, Waits },
		offers,
		runs,
	}: {
		contract: PersistentContract;
		offers: (choice: ModelChoice) => boolean;
		runs: (agent: Agent, model: Model<Api> | undefined) => boolean;
	},
) {
	const Doc = persistentDoc(id);
	let open: { harness: OpenHarness; selected?: boolean } | undefined;
	let main: ConversationKey | undefined;
	let choice: ModelChoice | null = null;
	let requested = false;
	let checkedInput: SubmissionId | undefined;
	const listeners = new Set<() => void>();
	const refreshes = new Set<() => void>();
	const offered = () => !!choice && offers(choice);
	const active = () => (open?.selected || requested) && offered();
	// Selection alone is not a run. Only attest the main request this provider actually handled.
	let running: EntryId | undefined;
	let interrupted: SubmissionId | undefined;
	host.serve(Waits, {
		compose: () => ({
			active: (id, first) =>
				!!main && id === conversationId(main) && running === first && active(),
			takeInterruption(input) {
				if (input !== interrupted) return false;
				interrupted = undefined;
				return true;
			},
		}),
	});
	function resetRun() {
		requested = false;
		running = undefined;
		interrupted = undefined;
		checkedInput = undefined;
	}
	function setRequested(enabled: boolean) {
		if (requested === enabled) return;
		requested = enabled;
		changed();
	}
	function changed() {
		// Each call can add its replacement, so walk what is there now.
		for (const listener of [...listeners]) listener();
		for (const refresh of [...refreshes]) refresh();
	}
	contribute(host, id + "-watch", (part) => {
		part.on(part.registry(SessionSettings), ({ value }) => {
			const known = value?.known && !value.ended ? value : undefined;
			if (main !== known?.main) {
				resetRun();
			}
			main = known?.main;
			choice = known
				? (known.conversations.get(known.main)?.model ?? known.model)
				: null;
			changed();
		});
		part.on(part.registry(SessionHarness), async ({ value }, ctx) => {
			// Until this harness has loaded its selection, neither report off nor accept a write.
			const current = value && { harness: value };
			open = current;
			resetRun();
			changed();
			if (!value) return;
			const state = await value.durable.snapshot(Doc, ctx);
			if (open && open === current) {
				open.selected = state?.enabled ?? false;
				changed();
			}
		});
	});
	const isMain = (
		conversation: Parameters<typeof conversationId>[0] | string,
	) => !!main && conversation === main;
	host.serve(
		Mode,
		({ conversation }, _principal, _admitted, obj) => {
			const status = obj.writable<"hidden" | "on" | "paused" | "off">("hidden");
			function sync() {
				const selected = open?.selected;
				const next =
					selected === undefined || !isMain(conversation)
						? "hidden"
						: !offered()
							? selected
								? "paused"
								: "hidden"
							: selected
								? "on"
								: "off";
				if (status.value !== next) status.set(next);
			}
			obj.onLive(async (ctx) => {
				listeners.add(sync);
				sync();
				try {
					await untilAborted(ctx);
				} finally {
					listeners.delete(sync);
				}
			});
			return {
				status: () => obj.derive([status], ([v]) => v),
				select: async ({ enabled }, ctx) => {
					const current = open;
					if (current?.selected === undefined) return false;
					const target = choice;
					const valid = () =>
						open === current &&
						!current.harness.closing &&
						isMain(conversation) &&
						choice?.provider === target?.provider &&
						choice?.model === target?.model &&
						(!enabled || offered()) &&
						!ctx.abortSignal?.aborted;
					if (!valid()) return false;
					const ok = await current.harness.durable.commit(async (tx) => {
						const key = conversationId(conversation);
						const record = await tx.conversation(key);
						if (!record || record.owner || (await tx.doc(LiveDoc, key)).run)
							return false;
						const state = await tx.doc(Doc);
						if (!valid()) return false;
						state.enabled = enabled;
						return true;
					}, ctx);
					if (ok && open === current) {
						current.selected = enabled;
						changed();
					}
					return ok;
				},
			};
		},
		{ admit: admitBySessionAccess(Mode) },
	);
	return {
		changed,
		active,
		/** The main conversation, for request hooks. */
		main: () => (main ? conversationId(main) : undefined),
		tools: (): HarnessTool[] =>
			active()
				? [
						persistentSleep(active, listeners, (input) => {
							interrupted = input;
						}),
					]
				: [],
		again(refresh: () => void) {
			refreshes.add(refresh);
			for (const listener of listeners) listener();
			return () => {
				refreshes.delete(refresh);
			};
		},
		/** Adds the instructions, the budget and the time to main requests. */
		extension: (inUse: () => boolean) =>
			defineExtension({
				name: id,
				hooks: [
					hook(GenerationTask, {
						async beforeRequest({ messages }, api, ctx) {
							if (!inUse() || !open || !main) return;
							if (api.conversationId !== conversationId(main)) return;
							const run = (await api.snapshot(LiveDoc, api.conversationId, ctx))
								?.run;
							if (interrupted !== run?.inputs.at(-1)) interrupted = undefined;
							if (!open.selected && !requested) {
								const { durable } = open.harness;
								const inputs = run?.inputs;
								const latest = inputs?.at(-1);
								// A steer can join the run between requests. Don't reread
								// large inputs after every tool call.
								if (inputs && latest !== checkedInput) {
									setRequested(
										await durable.commit(
											(tx) => agentRequestedPersistent(tx, inputs),
											ctx,
										),
									);
									checkedInput = latest;
								}
							}
							if (
								!open.selected &&
								!requested &&
								!messages.some(
									(m) =>
										m.role === "system" &&
										typeof m.content === "string" &&
										m.content.startsWith("<persistent_mode>"),
								)
							)
								return;
							const agent = await api.agent(ctx);
							const ref = agent.model;
							const supported =
								!!ref &&
								runs(agent, api.models.getModel(ref.provider, ref.modelId));
							running = supported && active() ? run?.first : undefined;
							return persistentMessages(
								Doc,
								Reminder,
								open.harness.durable,
								api,
								ctx,
								messages,
								supported,
								requested,
								agent.tools.some(({ name }) => name === "stay_quiet"),
							);
						},
						onRunEnd(_end, api) {
							if (main && api.conversationId === conversationId(main)) {
								running = undefined;
								interrupted = undefined;
								setRequested(false);
							}
						},
					}),
				],
			}),
	};
}
