// Worker facet of howaboua.comms: durable notes, history, context rollover, board, and swarm-only `needs_user`.
// Outside active /swarm sessions, `needs_user` and `SWARM_GUIDANCE` are never registered or discoverable.

import {
	agentTool,
	type Context,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	obj,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	unknown,
	until,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	conversationKey,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Conversation,
	ConversationBusy,
	type ConversationId,
	defineExtension,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	defineTool,
	HarnessPlugins,
	type HarnessTool,
	type HeldThing,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { jsonResult } from "./result.ts";
import { BoardReads } from "./board/board-reads.ts";
import {
	BOARD_TOOL,
	createBoardNoticeHook,
	createBoardSection,
	createBoardTool,
	sessionBoardId,
} from "./board/board-engine.ts";
import {
	reader,
	snapshot,
	markSeen,
	follow,
	publish,
} from "./board/board-view.ts";
import {
	COMMS_SWITCHES,
	CommsSession,
	CommsSettingsKind,
	type CommsSwitch,
} from "./contract.ts";
import { createHistoryTool, HISTORY_TOOL } from "./notes/history.ts";
import {
	createWindowHook,
	createNewContextTool,
	createNotesSection,
	createNotesTool,
	createReminderHook,
	deleteSavedNote,
	listSavedNotes,
	NOTES_TOOL,
	readSavedNote,
	WindowState,
	NotesState,
	checkpointRound,
	writeSavedNote,
} from "./notes/notes-engine.ts";
import { commsPlugin } from "./plugin.ts";
import {
	NEW_CONTEXT_TOOL,
	sessionNaming,
} from "./notes/new-context-contract.ts";
import { automaticRollover } from "./notes/rollover.ts";
import {
	createNeedsUserTool,
	createSwarmDetectHook,
	createSwarmSection,
} from "./swarm/swarm-agent.ts";
import { readSwarmSnapshot } from "./swarm/swarm-snapshot.ts";
import {
	hasActiveSwarm,
	startSwarmInTx,
	stopSwarmInTx,
	swarmCoordinator,
	SwarmDoc,
	swarmParticipants,
} from "./swarm/swarm-store.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import { MemoryOwners } from "./shared/roam-resident/memory.ts";

type Held = HeldThing<typeof CommsSettingsKind>;

const MEMORY_SWITCHES = new Set<CommsSwitch>([
	"notes",
	"history",
	"new-context",
]);

const SWITCH_OF: Readonly<Record<string, CommsSwitch>> = {
	[NOTES_TOOL]: "notes",
	[HISTORY_TOOL]: "history",
	[NEW_CONTEXT_TOOL]: "new-context",
	[BOARD_TOOL]: "board",
};

export default defineFacet((host, self) => {
	host.serve(MemoryOwners, {
		compose: (table) => table.some(({ value }) => value),
	});
	let mainConversation: ConversationId | undefined;
	const agents = new Map<string, ConversationId>();
	// Per-facet reactive state shared between hooks, `thingHarness`, and served `CommsSession` instances.
	let currentSession: SessionId | undefined;
	let currentHarness: OpenHarness | undefined;
	let withdrawRequests: (
		requests: readonly string[],
		ctx: Context,
	) => Promise<void> = async () => {};
	let rev = 0;
	let isSwarmActive = false;
	let swarmToolsActive = false;
	let yieldedToResident = false;
	const stateListeners = new Set<() => void>();
	let refreshHarness: (() => void) | undefined;
	let effective: Held | undefined;
	const settings = () =>
		effective?.ref.state.value.kind === "live"
			? withTicks(effective.ref, "use")
			: undefined;
	const inEffect = (thing: string) => thing === effective?.thing;
	const swarmStartBlocker = (id: ConversationId) => {
		const use = settings();
		if (!use || use.disabled.value.includes("board")) {
			const nextDisabled = (use?.disabled.value ?? []).filter(
				(name) => name !== "board",
			);
			return (
				'Board is switched off in Comms settings. Request enabling it via pi__things__workspace__request with kind "howaboua.comms.settings" and prefill ' +
				JSON.stringify({ input: { disabled: nextDisabled } }) +
				"."
			);
		}
		if (id !== mainConversation)
			return "Start the swarm in the main conversation. Subagent reports go there.";
		return undefined;
	};
	const notifyState = () => {
		for (const listener of stateListeners) listener();
	};
	const bumpRevision = () => {
		rev += 1;
		notifyState();
	};
	const setSwarmTools = (active: boolean) => {
		if (swarmToolsActive === active) return;
		swarmToolsActive = active;
		refreshHarness?.();
	};
	const setSwarm = (active: boolean) => {
		isSwarmActive = active;
		setSwarmTools(active);
		notifyState();
	};
	const setYieldedToResident = (yielded: boolean) => {
		if (yieldedToResident === yielded) return;
		yieldedToResident = yielded;
		refreshHarness?.();
		bumpRevision();
	};

	const getConversation = async (
		id: ConversationId,
		ctx: Context,
	): Promise<Conversation | undefined> => {
		return currentHarness?.durable.conversation(id, ctx);
	};

	const boardIdOf = (): string => {
		if (!currentSession) throw invalid("args", "Comms session is not ready");
		return sessionBoardId(currentSession);
	};

	const showMarkers = () => {
		const use = settings();
		return (
			!yieldedToResident &&
			!!use &&
			use.noteSaveMarkers.value &&
			!use.disabled.value.includes("notes")
		);
	};
	const auto = automaticRollover(
		() => {
			const use = settings();
			return {
				noteSaveMarkers: showMarkers(),
				normalCompaction: use?.normalCompaction.value ?? false,
				enabled:
					!yieldedToResident &&
					!!use &&
					!use.disabled.value.includes("notes") &&
					!use.disabled.value.includes("new-context"),
				taskCompletionRollover:
					!yieldedToResident &&
					!!use &&
					use.taskCompletionRollover.value &&
					use.newWindowRequests.value !== "off",
				idleMinutes: use?.idleRolloverMinutes.value ?? 0,
				tail: use?.rolloverTail.value ?? "off",
			};
		},
		getConversation,
		bumpRevision,
	);
	// Lifecycle hooks only (NO tools, NO swarm prompt section).
	const makeHooks = (sessionId: string) =>
		defineExtension({
			name: "howaboua.comms.hooks",
			tasks: [auto.idle],
			hooks: [
				auto.compact,
				auto.after,
				createWindowHook(
					getConversation,
					(id) =>
						[...agents].find(([, conversation]) => conversation === id)?.[0],
					(id) => id === mainConversation,
				),
				createReminderHook(() => {
					const use = settings();
					if (
						yieldedToResident ||
						!use ||
						use.disabled.value.includes("notes") ||
						use.disabled.value.includes("new-context") ||
						use.newWindowRequests.value === "off"
					)
						return;
					return {
						interval: use.taskBoundaryReminderTokens.value,
						taskCompletionRollover: use.taskCompletionRollover.value,
					};
				}, getConversation),
				createSwarmDetectHook({
					sessionId,
					swarmStartBlocker,
					getConversation,
					onActivated: () => {
						setSwarm(true);
						bumpRevision();
					},
				}),
				createBoardNoticeHook(sessionBoardId(sessionId), getConversation),
			],
		});

	// Reusable tool instances (guarded per held settings thing).
	const sharedAgents = (id: ConversationId) =>
		settings()?.shareSubagentContext.value && [...agents.values()].includes(id)
			? agents
			: undefined;
	const notesTool = createNotesTool(
		() => bumpRevision(),
		Date.now,
		showMarkers,
		sharedAgents,
	);
	const historyTool = createHistoryTool(
		() => settings()?.rankedHistorySearch.value ?? false,
		sharedAgents,
	);
	const needsUserTool = createNeedsUserTool(
		boardIdOf,
		() => currentSession,
		agents,
		bumpRevision,
	);
	contribute(host, commsPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[NOTES_TOOL]: { alias: "notes", exposure: "direct" },
			[HISTORY_TOOL]: { alias: "history" },
			[BOARD_TOOL]: { alias: "board" },
			[needsUserTool.name]: { alias: "needs_user" },
		});
	});
	const notesSection = createNotesSection((id) => {
		const use = settings();
		const rollover = !!use && !use.disabled.value.includes("new-context");
		return {
			manual: rollover && use.newWindowRequests.value !== "off",
			history: !!use && !use.disabled.value.includes("history"),
			taskCompletionRollover: rollover && use.taskCompletionRollover.value,
			shareSubagentContext: sharedAgents(id) !== undefined,
		};
	});
	const swarmSection = createSwarmSection();

	const boardTool = createBoardTool({
		main: () => mainConversation,
		agents,
		coordinator: swarmCoordinator,
		boardId: boardIdOf,
		getHarness: () => currentHarness?.durable,
		participants: (tx, board, thread, joining) =>
			swarmParticipants(tx, board, thread, agents, joining),
		author: (id) => {
			const name = [...agents].find(([, agent]) => agent === id)?.[0];
			return {
				kind: "conversation",
				conversation: conversationKey(id),
				name: name ?? `/${id}`,
				...(id === mainConversation ? { main: true as const } : {}),
			};
		},
		onChange: bumpRevision,
	});

	// Separate contributor for `HarnessPlugins`: MUST NOT depend on `SessionHarness` (avoids registry cycle).
	contribute(host, commsPlugin.id("hooks"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		part.contribute(HarnessPlugins, [makeHooks(runtime.value.session)]);
	});

	contribute(host, commsPlugin.id("harness-watch"), (part) => {
		part.on(part.registry(SessionSettings), ({ value }) => {
			agents.clear();
			mainConversation =
				value?.known && !value.ended ? conversationId(value.main) : undefined;
			if (value?.known && mainConversation !== undefined) {
				agents.set("main", mainConversation);
				for (const [key, row] of value.conversations) {
					if (row.name && !row.archived)
						agents.set(row.name, conversationId(key));
				}
			}
			bumpRevision();
		});
		const runtime = part.registry(WorkerRuntime);
		const harness = part.registry(SessionHarness);
		part.on(harness, async (snap, ctx) => {
			const open = snap.value;
			currentHarness = open;
			const active = open ? await hasActiveSwarm(open.durable, ctx) : false;
			if (!ctx.abortSignal?.aborted && open === harness.value) setSwarm(active);
		});
		part.onLive(async (ctx) => {
			const session = runtime.value.session;
			const runtimeHost = runtime.value.host;
			currentSession = session;
			withdrawRequests = async (requests, callCtx) => {
				if (!requests.length) return;
				try {
					await runtimeHost.root(async (rootCtx) => {
						const writes = await rootCtx.get(SessionRequestWrites, {
							session,
						});
						for (const request of requests) {
							try {
								await writes.withdraw(
									{ request: request as RequestId },
									rootCtx,
								);
							} catch (error) {
								if (rootCtx.abortSignal?.aborted) throw error;
							}
						}
					}, callCtx);
				} catch (error) {
					if (callCtx.abortSignal?.aborted) throw error;
				}
			};
			try {
				await untilAborted(ctx);
			} finally {
				if (currentSession === session) {
					currentSession = undefined;
					withdrawRequests = async () => {};
					currentHarness = undefined;
					mainConversation = undefined;
					agents.clear();
					setSwarm(false);
				}
			}
		});
	});

	contribute(host, commsPlugin.id("memory-owners-watch"), (part) => {
		const owners = part.registry(MemoryOwners);
		part.on(owners, ({ value }) => setYieldedToResident(Boolean(value)));
		part.onLive(async (ctx) => {
			setYieldedToResident(Boolean(owners.value));
			try {
				await untilAborted(ctx);
			} finally {
				setYieldedToResident(false);
			}
		});
	});

	thingHarness(self, CommsSettingsKind, (things, { here }) => {
		const nearest = things.at(-1);
		const use =
			nearest === undefined ? undefined : withTicks(nearest.ref, "use");
		if (!nearest || !use) return {};
		const disabled = use.disabled.value;
		const effectiveDisabled = yieldedToResident
			? [
					...new Set<CommsSwitch>([
						...disabled,
						"notes",
						"history",
						"new-context",
					]),
				]
			: disabled;
		const naming = sessionNaming(here, (id) => id === mainConversation);
		const baseTools: HarnessTool[] = [
			notesTool,
			historyTool,
			...(use.newWindowRequests.value !== "off" &&
			!effectiveDisabled.includes("notes")
				? [
						createNewContextTool(naming.permission, Date.now, () => ({
							newWindowRequests: use.newWindowRequests.value,
							taskCompletionRollover: use.taskCompletionRollover.value,
						})),
					]
				: []),
			boardTool,
		].filter((tool) => !effectiveDisabled.includes(SWITCH_OF[tool.name]!));
		const configTool = defineTool({
			name: agentTool(CommsSettingsKind.name, "config"),
			description:
				"Read effective Comms settings (active tools, rollover policy, notes options, resident memory yielding, and whether a swarm is active).",
			parameters: obj({}),
			structuredOutputSchema: unknown(),
			replay: "safe",
			execute: async () => {
				const off = [...use.disabled.value];
				const yielded = yieldedToResident;
				const notesOn = !yielded && !off.includes("notes");
				return jsonResult({
					thing: nearest.thing,
					name: nearest.ref.name.value,
					disabled: off,
					yieldedToResident: yielded,
					tools: {
						notes: notesOn,
						history: !yielded && !off.includes("history"),
						newContext:
							notesOn &&
							!off.includes("new-context") &&
							use.newWindowRequests.value !== "off",
						board: !off.includes("board"),
					},
					taskBoundaryReminderTokens: use.taskBoundaryReminderTokens.value,
					idleRolloverMinutes: use.idleRolloverMinutes.value,
					rolloverTail: use.rolloverTail.value,
					newWindowRequests: use.newWindowRequests.value,
					normalCompaction: use.normalCompaction.value,
					taskCompletionRollover: use.taskCompletionRollover.value,
					rankedHistorySearch: use.rankedHistorySearch.value,
					noteSaveMarkers: !yielded && use.noteSaveMarkers.value,
					shareSubagentContext: use.shareSubagentContext.value,
					swarmActive: isSwarmActive,
				});
			},
		});
		const tools: HarnessTool[] = [
			guarded(configTool, nearest, inEffect, () => yieldedToResident),
			...baseTools.map((tool) =>
				guarded(tool, nearest, inEffect, () => yieldedToResident),
			),
		];
		const prompt = [
			...(!effectiveDisabled.includes("notes") ? [notesSection] : []),
			...(!effectiveDisabled.includes("board")
				? [createBoardSection(!effectiveDisabled.includes("notes"))]
				: []),
		];

		// ONLY expose `needs_user` and `SWARM_GUIDANCE` when `/swarm` is active.
		if (swarmToolsActive && !effectiveDisabled.includes("board")) {
			tools.push(
				guarded(needsUserTool, nearest, inEffect, () => yieldedToResident),
			);
			prompt.push(swarmSection);
		}

		const watchSettings = againAll(
			againWhen([use.disabled], (off) =>
				COMMS_SWITCHES.filter((n) => off.includes(n)).join(","),
			),
			againWhen([use.taskBoundaryReminderTokens], (t) => t),
			againWhen([use.idleRolloverMinutes], (m) => m),
			againWhen([use.rolloverTail], (v) => v),
			againWhen([use.newWindowRequests], (v) => v),
			againWhen([use.taskCompletionRollover], (v) => v),
			againWhen([use.rankedHistorySearch], (v) => v),
			againWhen([use.noteSaveMarkers], (v) => v),
			againWhen([use.shareSubagentContext], (v) => v),
		);

		return {
			description:
				"Notes that survive a context rollover, conversation history, a shared Board and /swarm state",
			tools,
			hooks: tools.some((tool) => tool.name === NEW_CONTEXT_TOOL)
				? [naming.declaration]
				: [],
			prompt,
			again: (refresh) => {
				const stop = watchSettings(refresh);
				effective = nearest;
				bumpRevision();
				refreshHarness = refresh;
				return () => {
					if (refreshHarness === refresh) {
						refreshHarness = undefined;
						effective = undefined;
					}
					stop();
				};
			},
		};
	});

	// Worker-served remote for Comms session panes.
	host.serve(
		CommsSession,
		(_params, _principal, _admitted, obj) => {
			const revW = obj.writable(rev);
			const boardReads = new BoardReads();
			const activeW = obj.writable(isSwarmActive);
			const revOut = obj.derive([revW], ([v]) => v);
			const activeOut = obj.derive([activeW], ([v]) => v);
			const sync = () => {
				if (revW.value !== rev) revW.set(rev);
				if (activeW.value !== isSwarmActive) activeW.set(isSwarmActive);
			};
			obj.onLive(async (ctx) => {
				stateListeners.add(sync);
				sync();
				try {
					await untilAborted(ctx);
				} finally {
					stateListeners.delete(sync);
				}
			});
			const harness = obj.registry(SessionHarness);
			const openHarness = async (ctx: Context): Promise<OpenHarness> =>
				(await until(harness, (found) => found !== undefined, ctx))!;
			return {
				revision: () => revOut,
				swarmActive: () => activeOut,
				boardSnapshot: async ({ thread }, ctx) => {
					const open = await openHarness(ctx);
					return open.durable.commit(
						(tx) =>
							snapshot(
								tx,
								boardIdOf(),
								reader(ctx.principal).author,
								agents,
								thread,
								boardReads,
							),
						ctx,
					);
				},
				boardSeen: async ({ thread, seq }, ctx) => {
					const open = await openHarness(ctx);
					const changed = await open.durable.commit(
						(tx) =>
							markSeen(
								tx,
								boardIdOf(),
								reader(ctx.principal).author,
								thread,
								seq,
							),
						ctx,
					);
					if (changed) bumpRevision();
					return changed;
				},
				followBoard: async ({ target, enabled }, ctx) => {
					const open = await openHarness(ctx);
					const result = await open.durable.commit(
						(tx) =>
							follow(
								tx,
								boardIdOf(),
								reader(ctx.principal).author,
								target,
								enabled,
							),
						ctx,
					);
					bumpRevision();
					return result;
				},
				publishBoard: async ({ target, text }, ctx) => {
					const open = await openHarness(ctx);
					const result = await open.durable.commit(
						(tx) =>
							publish(
								tx,
								boardIdOf(),
								mainConversation,
								reader(ctx.principal),
								target,
								text,
								agents,
							),
						ctx,
					);
					bumpRevision();
					return result;
				},
				changeBoardStatus: async ({ thread, status, text }, ctx) => {
					const open = await openHarness(ctx);
					const result = await open.durable.commit(
						(tx) =>
							publish(
								tx,
								boardIdOf(),
								mainConversation,
								reader(ctx.principal),
								{ thread },
								text,
								agents,
								status,
							),
						ctx,
					);
					bumpRevision();
					return result;
				},
				listNotes: async ({ conversation }, ctx) => {
					const open = await openHarness(ctx);
					return listSavedNotes(
						open.durable,
						conversationId(conversation),
						ctx,
					);
				},
				savedAnswerTime: async ({ conversation }, ctx) => {
					if (!showMarkers()) return null;
					const open = await openHarness(ctx);
					const id = conversationId(conversation);
					return open.durable.commit(async (tx) => {
						const state = await tx.doc(WindowState, id);
						if (
							!state.savedAnswer ||
							!state.window ||
							state.savedAnswer !== (await tx.latestEntryId(id))
						)
							return null;
						if (
							!(await checkpointRound(
								tx,
								id,
								state.window,
								await tx.doc(NotesState, id),
							))
						)
							return null;
						const message = (await tx.entry(state.savedAnswer))?.model?.[0];
						return message?.role === "assistant" ? message.timestamp : null;
					}, ctx);
				},
				readNote: async ({ conversation, path }, ctx) => {
					const open = await openHarness(ctx);
					return readSavedNote(
						open.durable,
						conversationId(conversation),
						path,
						ctx,
					);
				},
				writeNote: async ({ conversation, path, text }, ctx) => {
					const open = await openHarness(ctx);
					const summary = await writeSavedNote(
						open.durable,
						conversationId(conversation),
						path,
						text,
						ctx,
					);
					bumpRevision();
					return summary;
				},
				deleteNote: async ({ conversation, path }, ctx) => {
					const open = await openHarness(ctx);
					const deleted = await deleteSavedNote(
						open.durable,
						conversationId(conversation),
						path,
						ctx,
					);
					if (deleted) bumpRevision();
					return { deleted };
				},
				swarmSnapshot: async ({ after }, ctx) => {
					const open = await openHarness(ctx);
					return readSwarmSnapshot(
						open.durable,
						boardIdOf(),
						after,
						ctx,
						boardReads,
					);
				},
				startSwarm: async ({ conversation, title, task }, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind !== "person")
						throw forbidden("Only people can start a swarm");
					const open = await openHarness(ctx);
					await open.ready(ctx);
					const coordinator = await open.durable.conversation(
						conversationId(conversation),
						ctx,
					);
					if (!coordinator) throw invalid("args", "Unknown swarm coordinator");
					const boardId = boardIdOf();
					let admitted = false;
					try {
						await coordinator.commit(async (tx) => {
							const blocker = swarmStartBlocker(coordinator.id);
							if (blocker) throw invalid("args", blocker);
							if ((await tx.doc(SwarmDoc)).swarms[boardId]?.active)
								throw invalid("args", "A swarm is already active");
							await startSwarmInTx(tx, {
								boardId,
								person: reader(principal),
								conversationId: coordinator.id,
								title,
								task,
							});
							// Only the pane needs a new input. /swarm is already a user turn.
							const draft = inputDraft(
								{
									kind: "person",
									person: principal.person,
									name: principal.name,
								},
								task,
								[],
							);
							await coordinator.admit(tx, { ...draft, whenBusy: "reject" });
							// Durable can schedule the first generation before commit resolves.
							admitted = true;
							setSwarmTools(true);
						}, ctx);
					} catch (error) {
						if (admitted) setSwarmTools(isSwarmActive);
						if (error instanceof ConversationBusy)
							throw invalid("args", "Wait for the current turn to finish");
						throw error;
					}
					setSwarm(true);
					bumpRevision();
					return null;
				},
				stopSwarm: async (_args, ctx) => {
					const open = await openHarness(ctx);
					const boardId = boardIdOf();
					const { openRequests } = await open.durable.commit(
						(tx) => stopSwarmInTx(tx, boardId),
						ctx,
					);
					await withdrawRequests(openRequests, ctx);
					const active = await hasActiveSwarm(open.durable, ctx);
					setSwarm(active);
					bumpRevision();
					return null;
				},
				resolveSwarmNeed: async ({ id }, ctx) => {
					const open = await openHarness(ctx);
					const boardId = boardIdOf();
					const removed = await open.durable.commit(async (tx) => {
						const swarm = (await tx.doc(SwarmDoc)).swarms[boardId];
						if (!swarm?.needs?.length) return undefined;
						const target = swarm.needs.find((need) => need.id === id);
						if (!target) return undefined;
						swarm.needs = swarm.needs.filter((need) => need.id !== id);
						return { request: target.request };
					}, ctx);
					if (removed) {
						if (removed.request) await withdrawRequests([removed.request], ctx);
						bumpRevision();
					}
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(CommsSession) },
	);
});

function guarded(
	tool: HarnessTool,
	held: Held,
	inEffect: (thing: string) => boolean,
	yieldedToResident: () => boolean,
): HarnessTool {
	const key = SWITCH_OF[tool.name];
	const name = tool.name.split("__").at(-1);
	return {
		...tool,
		execute: async (args, api, context) => {
			if (held.ref.state.value.kind === "loading") {
				try {
					await until(held.ref.state, (now) => now.kind !== "loading", context);
				} catch {
					context.abortSignal?.throwIfAborted();
				}
			}
			if (!inEffect(held.thing)) {
				throw forbidden(
					`${name} comes from Comms settings no longer in effect`,
				);
			}
			const use =
				held.ref.state.value.kind === "live"
					? withTicks(held.ref, "use")
					: undefined;
			if (use === undefined) throw forbidden(`${name} is no longer available`);
			if (key !== undefined && yieldedToResident() && MEMORY_SWITCHES.has(key))
				throw forbidden(
					`${name} is yielded to this session's resident memory owner`,
				);
			if (
				key !== undefined &&
				(use.disabled.value.includes(key) ||
					(key === "new-context" && use.disabled.value.includes("notes")))
			)
				throw forbidden(`${name} is switched off in Comms settings`);
			return tool.execute(args, api, context);
		},
	} as HarnessTool;
}
