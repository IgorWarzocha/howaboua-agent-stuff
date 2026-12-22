// Unified in-process Psychoscript runtime for howaboua.pcc, supporting both
// Psychoscript Code (`exec`, `wait`) and Psychoscript Notebook
// (`exec`, `wait`, `notebook` with named erasable-TypeScript notebooks & isolated cells).

import { WAIT_DESCRIPTION } from "../shared/tool-copy.ts";
import {
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	int,
	type JsonValue,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	type Agent,
	type ConversationId,
	defineDoc,
	type ToolExecutionApi,
	type WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
	type OpenHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Runtime } from "psychoscript";
import { CellOutput } from "./cell-output.ts";
import { formatCellDiagnostic } from "../shared/cell-diagnostic.ts";
import { CellTools, type CellToolSettings } from "./cell-tools.ts";
import {
	type ActiveCell,
	cellResult,
	waitForCell,
	cellRuntime,
} from "./psychoscript-cell.ts";
import { modelsTool } from "../models-tool.ts";
import { notebookTools } from "../notebook/tools.ts";
import type { NotebookView } from "../notebook/contract.ts";
import { ShellSessions } from "../shell/sessions.ts";
import {
	createDeliverShellExit,
	type DeliverShellExit,
} from "../shell/completion.ts";
import { cellRegistrations } from "../catalog/translation.ts";
import { bindingStatus } from "../notebook/binding-status.ts";
import {
	isAutoReasoningSupported,
	isModelInScope,
	type ModelScopeMode,
} from "../model-scope.ts";
import { PsychoscriptStore } from "./psychoscript-store.ts";

const RESET_RE = /^\/\/\s*@exec:\s*\{\s*"reset"\s*:\s*true\s*\}$/;

const CodeStoreDoc = defineDoc<{ entries: Record<string, string> }>({
	kind: "howaboua.pcc.psychoscript-code.store",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({ entries: {} }),
});

type SessionSlot = {
	aliases?: Map<string, string>;
	session: Runtime.Session | undefined;
	activeCell: ActiveCell | undefined;
};

type ConvState = {
	readonly shells: ShellSessions;
	readonly store: PsychoscriptStore;
	stopped: boolean;
	hydrated: boolean;
	persisted: Promise<void>;
	readonly slot: SessionSlot;
	readonly cells: Map<string, ActiveCell>;
	cellSeq: number;
};

export interface PsychoscriptControllerConfig extends CellToolSettings {
	readonly modelScope: ModelScopeMode;
	readonly modelOverrides: Readonly<Record<string, boolean>>;
}

export interface PsychoscriptController {
	deliverShellExit: DeliverShellExit;
	bindings: ReturnType<typeof bindingStatus>;
	checkpoint(id: ConversationId): Promise<void>;
	stop(): Promise<void>;
	codeTools(): HarnessTool[];
	notebookTools(): HarnessTool[];
}

const OUT_OF_SCOPE_MESSAGE =
	"Execution is outside the active PCC model scope for this model. Adjust PCC model scope to enable it.";

type ProviderLookup = {
	getProviderType: (id: string) => string | undefined;
	allowAudio: (provider: string, modelId: string) => boolean;
};
async function assertInScope(
	api: ToolExecutionApi,
	context: Context,
	config: PsychoscriptControllerConfig,
	{ getProviderType, allowAudio }: ProviderLookup,
) {
	const agent = await api.agent(context);
	const model = agent.model
		? api.models.getModel(agent.model.provider, agent.model.modelId)
		: undefined;
	if (
		!isModelInScope(
			model
				? {
						provider: model.provider,
						providerType: getProviderType(model.provider),
						api: model.api,
						id: model.id,
					}
				: agent.model
					? {
							provider: agent.model.provider,
							providerType: getProviderType(agent.model.provider),
							id: agent.model.modelId,
						}
					: undefined,
			config.modelScope,
			config.modelOverrides,
		)
	) {
		throw new Error(OUT_OF_SCOPE_MESSAGE);
	}
	const id = model?.id ?? agent.model?.modelId ?? "";

	return {
		callable: cellRegistrations(
			agent,
			config.presentations,
			!!model && isAutoReasoningSupported(model),
		),
		allowAudio: !!agent.model && allowAudio(agent.model.provider, id),
	};
}

/** Creates the shared Psychoscript Code and Notebook controller for `howaboua.pcc`. */
export function createPsychoscriptController(
	options: ProviderLookup & {
		getConfig: () => PsychoscriptControllerConfig;
		getHarness: () => OpenHarness | undefined;
		getRuntime: () => WorkerRuntime;
		acquireShell: () => () => void;
		publish: (id: ConversationId, view: NotebookView | null) => void;
	},
): PsychoscriptController {
	let warmed = false;
	const codeStates = new Map<ConversationId, ConvState>();
	const authorize = (api: ToolExecutionApi, context: Context) =>
		assertInScope(api, context, options.getConfig(), options);
	function shells(id: ConversationId): ShellSessions | undefined {
		return codeStates.get(id)?.shells ?? notebooks.shells(id);
	}
	const deliverShellExit = createDeliverShellExit((id, session) =>
		shells(id)?.acknowledge(session),
	);
	const notebooks = notebookTools({ ...options, authorize, deliverShellExit });
	const bindings = bindingStatus(
		(id) => codeStates.get(id)?.slot.session?.bindings() ?? [],
		notebooks.status,
		shells,
	);

	const ensureWarm = async () => {
		if (!warmed) {
			await Runtime.warmup();
			warmed = true;
		}
	};

	const getState = (convId: ConversationId): ConvState => {
		let state = codeStates.get(convId);
		if (!state) {
			state = {
				shells: new ShellSessions(
					options.getHarness,
					options.getRuntime,
					options.acquireShell,
					deliverShellExit,
				),
				store: new PsychoscriptStore(),
				stopped: false,
				hydrated: false,
				persisted: Promise.resolve(),
				slot: { session: undefined, activeCell: undefined },
				cells: new Map(),
				cellSeq: 0,
			};
			codeStates.set(convId, state);
		}
		return state;
	};
	const runCell = async (params: {
		callable: Agent["callable"];
		allowAudio: boolean;
		state: ConvState;
		slot: SessionSlot;
		code: string;
		yieldMs: number;
		api: ToolExecutionApi;
		context: Context;
	}) => {
		const { state, slot, code, yieldMs, api, context } = params;
		await ensureWarm();
		if (state.stopped) throw new Error("Code Mode session closed");
		context.abortSignal?.throwIfAborted();
		if (slot.activeCell)
			throw new Error("A cell is still running; wait for it or stop it first.");
		const open = options.getHarness();

		const controller = new AbortController();
		const cellId = String(++state.cellSeq);
		const outputs = new CellOutput();
		const cell: ActiveCell = {
			tools: new CellTools(options.getConfig, state.shells, code),
			id: cellId,
			controller,
			outputs,
			done: Promise.resolve(),
			exited: false,
			evaluating: true,
			finished: false,
		};

		cell.tools.attach(api, context, params.callable);
		slot.activeCell = cell;
		if (!slot.session) {
			slot.aliases = new Map();
			slot.session = cellRuntime(
				false,
				state.store,
				slot.aliases,
				() => slot.activeCell,
			).experimental.session({ typescript: false });
		}
		state.cells.set(cellId, cell);
		const session = slot.session;
		if (slot.aliases) cell.tools.pin(slot.aliases);

		const runPromise = (async () => {
			try {
				const evalRes = await session.eval(code, {
					bindings: { ALL_TOOLS: cell.tools.contracts() },
					runId: cellId,
					signal: controller.signal,
					typescript: false,
				});
				if (!evalRes.ok && !cell.exited && evalRes.error.kind !== "Exit") {
					cell.error = formatCellDiagnostic(evalRes.error);
				}
			} catch (error) {
				if (!cell.exited && !controller.signal.aborted) {
					cell.error = error instanceof Error ? error.message : String(error);
				}
			} finally {
				if (controller.signal.aborted && !cell.exited)
					cell.error = "Cell cancelled; side effects may have occurred";
				cell.evaluating = false;
				cell.finished = true;
				if (slot.activeCell === cell) {
					slot.activeCell = undefined;
				}
				if (state.store.dirty && open) {
					// Serialize commits and snapshot at the head of the queue.
					state.persisted = state.persisted
						.then(async () => {
							if (
								!state.store.dirty ||
								open.closing ||
								open !== options.getHarness()
							)
								return;
							const conv = await open.durable.conversation(
								api.conversationId,
								BACKGROUND_CONTEXT,
							);
							if (!conv) return;
							const revision = state.store.revision;
							const entries = state.store.snapshot();
							await conv.commit(async (tx) => {
								const doc = await tx.doc(CodeStoreDoc, api.conversationId);
								doc.entries = entries;
							}, BACKGROUND_CONTEXT);
							state.store.markClean(revision);
						})
						.catch(() => {
							cell.error ??=
								"Store changes could not be persisted; side effects may have occurred";
						});
					await state.persisted;
				}
			}
		})();
		cell.done = runPromise;
		return observe(state, cell, yieldMs, context, params.allowAudio);
	};

	async function observe(
		state: ConvState,
		cell: ActiveCell,
		yieldMs: number,
		context: Context,
		allowAudio: boolean,
	) {
		let finished: boolean;
		try {
			finished = await waitForCell(cell, yieldMs, context);
		} catch (error) {
			state.cells.delete(cell.id);
			throw error;
		}
		if (finished) state.cells.delete(cell.id);
		return cellResult(cell, finished, allowAudio);
	}

	const buildWaitTool = (): HarnessTool =>
		defineTool({
			name: "wait",
			direct: true,
			callers: ["model"],
			description: WAIT_DESCRIPTION,
			parameters: obj({
				cellId: str(),
				yieldMs: opt(int({ min: 100, max: 300_000 })),
				terminate: opt(bool()),
			}),
			structuredOutputSchema: unknown(),
			replay: "unsafe",
			async execute(args, api, context) {
				const { callable, allowAudio } = await assertInScope(
					api,
					context,
					options.getConfig(),
					options,
				);
				const state = getState(api.conversationId);
				const cell = state.cells.get(args.cellId);
				if (!cell) throw new Error(`Unknown cellId: ${args.cellId}`);
				cell.tools.attach(api, context, callable);
				if (args.terminate && !cell.finished) cell.controller.abort();
				return observe(
					state,
					cell,
					args.yieldMs ?? 10_000,
					context,
					allowAudio,
				);
			},
		});

	let closing = Promise.resolve();
	return {
		bindings,
		deliverShellExit,
		notebookTools: () => [...notebooks.tools(), modelsTool(authorize)],
		checkpoint: notebooks.checkpoint,
		stop() {
			const draining = [closing, notebooks.stop()];
			for (const state of codeStates.values()) {
				state.stopped = true;
				draining.push(state.shells.close());
				for (const cell of state.cells.values()) cell.controller.abort();
			}
			codeStates.clear();
			bindings.clear();
			closing = Promise.allSettled(draining).then(() => {});
			return closing;
		},
		codeTools() {
			const execTool = defineTool({
				name: "exec",
				direct: true,
				callers: ["model"],
				description:
					"Persistent JavaScript. Globals: text(...), content(value), image(value), audio(value), generatedImage(value), console.log(...), store(k,v), load(k), exit(). Clear bindings with '// @exec: {\"reset\":true}'; stored values survive",
				parameters: obj({
					code: str(),
					yieldMs: opt(int({ min: 100, max: 300_000 })),
				}),
				structuredOutputSchema: unknown(),
				replay: "unsafe",
				async execute(args, api, context) {
					const config = options.getConfig();
					const { callable, allowAudio } = await assertInScope(
						api,
						context,
						config,
						options,
					);
					const state = getState(api.conversationId);
					if (!state.hydrated) {
						const snap = await api.snapshot(
							CodeStoreDoc,
							api.conversationId,
							context,
						);
						if (!state.hydrated && snap?.entries)
							state.store.hydrate(snap.entries);
						state.hydrated = true;
					}
					const slot = state.slot;
					if (RESET_RE.test(args.code.trim())) {
						const active = slot.activeCell;
						active?.controller.abort();
						state.cells.clear();
						delete slot.aliases;
						slot.session = undefined;
						if (active) await active.done;
						bindings.forget(api.conversationId);
						const summary = state.store.describeRetainedKeys();
						return {
							output: [
								{
									type: "text" as const,
									text: `Code Mode reset. All bindings cleared. ${summary}`,
								},
							],
							structuredOutput: { reset: true, summary } as JsonValue,
						};
					}
					if (slot.activeCell && !slot.activeCell.finished) {
						throw new Error(
							"A cell is still running; wait for it or stop it first.",
						);
					}
					return runCell({
						allowAudio,
						callable,
						state,
						slot,
						code: args.code,
						yieldMs: args.yieldMs ?? 30_000,
						api,
						context,
					});
				},
			});

			return [execTool, buildWaitTool(), modelsTool(authorize)];
		},
	};
}
