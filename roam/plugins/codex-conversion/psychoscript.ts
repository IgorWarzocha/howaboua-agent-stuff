// Unified in-process Psychoscript runtime for howaboua.pcc, supporting both
// Psychoscript Code (`exec`, `wait`) and Psychoscript Notebook
// (`exec`, `wait`, `notebook` with named erasable-TypeScript notebooks & isolated cells).

import {
	agentTool,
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
import { CellTools } from "./cell-tools.ts";
import {
	type ActiveCell,
	cellResult,
	waitForCell,
	cellRuntime,
} from "./psychoscript-cell.ts";
import { modelsTool } from "./models-tool.ts";
import { notebookTools } from "./notebook-tools.ts";
import type { NotebookView } from "./notebook-contract.ts";
import { ShellSessions } from "./shell/sessions.ts";
import { cellRegistrations } from "./translation.ts";
import { PccSettingsKind } from "./contract.ts";
import {
	isAutoReasoningSupported,
	isModelInScope,
	type ModelScopeMode,
} from "./model-scope.ts";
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

export interface PsychoscriptControllerConfig {
	readonly allowShell: boolean;
	readonly modelScope: ModelScopeMode;
	readonly modelOverrides: Readonly<Record<string, boolean>>;
}

export interface PsychoscriptController {
	checkpoint(id: ConversationId): Promise<void>;
	stop(): Promise<void>;
	codeTools(): HarnessTool[];
	notebookTools(): HarnessTool[];
}

const OUT_OF_SCOPE_MESSAGE =
	"Psychoscript execution is outside the active PCC model scope for this model. Adjust PCC model scope to enable it.";

type ProviderLookup = {
	getProviderType: (id: string) => string | undefined;
	isAudioProvider: (id: string) => boolean;
};
async function assertInScope(
	api: ToolExecutionApi,
	context: Context,
	config: PsychoscriptControllerConfig,
	{ getProviderType, isAudioProvider }: ProviderLookup,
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
			agent.callable,
			!!model && isAutoReasoningSupported(model),
		),
		allowAudio:
			!!agent.model &&
			isAudioProvider(agent.model.provider) &&
			/(?:^|\/)gpt-6\.3-astra(?:$|[-@])/i.test(id),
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
	const notebooks = notebookTools({ ...options, authorize });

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
		if (state.stopped) throw new Error("Psychoscript session closed");
		context.abortSignal?.throwIfAborted();
		if (slot.activeCell)
			throw new Error(
				`Cell ${slot.activeCell.id} is still running; call wait or terminate it first`,
			);
		const open = options.getHarness();

		const controller = new AbortController();
		const cellId = `psy-${++state.cellSeq}`;
		const outputs = new CellOutput();
		const cell: ActiveCell = {
			tools: new CellTools(
				() => options.getConfig().allowShell,
				state.shells,
				code,
			),
			id: cellId,
			controller,
			outputs,
			done: Promise.resolve(),
			exited: false,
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

		const cancel = () => controller.abort();
		context.abortSignal?.addEventListener("abort", cancel, { once: true });
		const runPromise = (async () => {
			try {
				const evalRes = await session.eval(code, {
					bindings: { ALL_TOOLS: cell.tools.contracts() },
					runId: cellId,
					signal: controller.signal,
					typescript: false,
				});
				if (!evalRes.ok && !cell.exited && evalRes.error.kind !== "Exit") {
					cell.error = evalRes.error.message ?? evalRes.error.kind;
				}
			} catch (error) {
				if (!cell.exited && !controller.signal.aborted) {
					cell.error = error instanceof Error ? error.message : String(error);
				}
			} finally {
				context.abortSignal?.removeEventListener("abort", cancel);
				if (controller.signal.aborted && !cell.exited)
					cell.error = "Cell cancelled; side effects may have occurred";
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

		let finished: boolean;
		try {
			finished = await waitForCell(cell, yieldMs, context);
		} catch (error) {
			state.cells.delete(cellId);
			throw error;
		} finally {
			context.abortSignal?.removeEventListener("abort", cancel);
		}
		if (finished) state.cells.delete(cell.id);
		return cellResult(cell, finished, params.allowAudio);
	};

	const buildWaitTool = (): HarnessTool =>
		defineTool({
			name: "wait",
			direct: true,
			callers: ["model"],
			description: "Wait for or terminate a running Psychoscript Code cell.",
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
				const yieldMs = args.yieldMs ?? 10_000;
				const finished = await waitForCell(cell, yieldMs, context);
				if (finished) state.cells.delete(cell.id);
				return cellResult(cell, finished, allowAudio);
			},
		});

	let closing = Promise.resolve();
	return {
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
			closing = Promise.allSettled(draining).then(() => {});
			return closing;
		},
		codeTools() {
			const execTool = defineTool({
				name: "exec",
				direct: true,
				callers: ["model"],
				description:
					"Execute JavaScript in the persistent in-process Psychoscript runtime. Globals: text(...), content(await tools.view_media({path})), image(value), audio(value), generatedImage(value), console.log(...), store(k, v), load(k), exit(), tools.exec_command and tools.write_stdin (when enabled). Pass '// @exec: {\"reset\":true}' to clear bindings.",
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
						slot.activeCell?.controller.abort();
						slot.session = undefined;
						const summary = state.store.describeRetainedKeys();
						return {
							output: [
								{
									type: "text" as const,
									text: `Psychoscript reset. All bindings cleared. ${summary}`,
								},
							],
							structuredOutput: { reset: true, summary } as JsonValue,
						};
					}
					if (slot.activeCell && !slot.activeCell.finished) {
						throw new Error(
							`Cell ${slot.activeCell.id} is still running; call wait or terminate it first`,
						);
					}
					return runCell({
						allowAudio,
						callable,
						state,
						slot,
						code: args.code,
						yieldMs: args.yieldMs ?? 10_000,
						api,
						context,
					});
				},
			});

			const bindingsTool = defineTool({
				name: agentTool(PccSettingsKind.name, "bindings"),
				description:
					"List live bindings in the conversation's Psychoscript Code session.",
				parameters: obj({}),
				structuredOutputSchema: unknown(),
				async execute(_args, api, context) {
					await assertInScope(api, context, options.getConfig(), options);
					const state = getState(api.conversationId);
					const slot = state.slot;
					const names = slot?.session
						? slot.session
								.bindings()
								.filter((b) => b.name !== "globalThis")
								.map((b) => b.name)
						: [];
					return {
						output: [
							{
								type: "text" as const,
								text: names.length ? names.join(", ") : "(no bindings)",
							},
						],
						structuredOutput: { bindings: names } as JsonValue,
					};
				},
			});

			return [execTool, buildWaitTool(), bindingsTool, modelsTool(authorize)];
		},
	};
}
