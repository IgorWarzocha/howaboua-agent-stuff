import { WAIT_DESCRIPTION } from "../shared/tool-copy.ts";
import {
	EXEC_CODE_DESCRIPTION,
	EXEC_CONSTRAINED_SAMPLING,
} from "../shared/exec-call.ts";
import { execSourceDescription } from "../shared/execution-copy.ts";
import {
	DEFAULT_EXEC_OUTPUT_TOKENS,
	DEFAULT_EXEC_YIELD_MS,
	DEFAULT_WAIT_MS,
	MAX_EXEC_OUTPUT_TOKENS,
	parseExecSource,
} from "../shared/exec-source.ts";
import {
	bool,
	type Context,
	described,
	int,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type {
	Agent,
	ConversationId,
	ToolExecutionApi,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
	type OpenHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Runtime } from "psychoscript";
import {
	defineNotebookTool,
	type NotebookCaller,
	type NotebookExecute,
} from "./actions.ts";
import {
	PsychoscriptNotebookClient,
	type NotebookToolResponse,
} from "./client.ts";
import type { NotebookView } from "./contract.ts";
import {
	createNamedNotebook,
	type NamedNotebook,
	type NotebookResponse,
} from "./named.ts";
import { notebookProfiles } from "./profiles.ts";
import { NotebookStorage } from "./storage.ts";
import { projectNotebook } from "./worker.ts";
import { ShellSessions } from "../shell/sessions.ts";
import type { DeliverShellExit } from "../shell/completion.ts";
import type { CellToolSettings } from "../runtime/cell-tools.ts";
import {
	CELL_GLOBALS,
	CELL_OUTPUT_LIMITS,
	limit,
	waitForShell,
} from "../runtime/psychoscript-cell.ts";

type Options = {
	getRuntime: () => WorkerRuntime;
	getHarness: () => OpenHarness | undefined;
	acquireShell: () => () => void;
	deliverShellExit: DeliverShellExit;
	getConfig: () => CellToolSettings;
	publish: (id: ConversationId, view: NotebookView | null) => void;
	authorize: (
		api: ToolExecutionApi,
		context: Context,
	) => Promise<{ callable: Agent["callable"]; allowAudio: boolean }>;
};

function workshop(options: Options, id: ConversationId, identity: string) {
	const open = options.getHarness();
	if (!open || open.closing) throw new Error("Notebook session closed");
	const runtime = options.getRuntime();
	const shells = new ShellSessions(
		options.getHarness,
		options.getRuntime,
		options.acquireShell,
		options.deliverShellExit,
	);
	const storage = new NotebookStorage(open.durable, id, identity);
	const profiles = notebookProfiles(runtime, options.getHarness);
	let closed = false;
	let locked = false;
	let named: NamedNotebook;
	function publish(response?: NotebookResponse) {
		if (!closed) options.publish(id, projectNotebook(named, response));
	}
	const nested: NotebookExecute = async (request, caller, ctx) => {
		await options.authorize(caller, ctx);
		if (closed) throw new Error("Notebook closed");
		return named.control(request, caller, ctx);
	};
	function client(shared: boolean, snapshot?: string) {
		return new PsychoscriptNotebookClient(
			{
				storage,
				profiles,
				shells,
				authorize: options.authorize,
				control: nested,
				getConfig: options.getConfig,
				name: () => named.name,
				publish,
			},
			shared,
			snapshot,
		);
	}
	const ordinary = client(false);
	named = createNamedNotebook((snapshot) => client(true, snapshot), ordinary, {
		runtime,
		harness: options.getHarness,
	});
	return {
		identity,
		shells,
		named,
		busy: () => locked || named.engine.busy(),
		async exclusive<T>(run: () => Promise<T>) {
			if (locked || closed) throw new Error("Notebook is busy or closed");
			locked = true;
			try {
				return await run();
			} finally {
				locked = false;
				publish();
			}
		},
		async capture(run: () => Promise<NotebookToolResponse>, ctx: Context) {
			let response: NotebookToolResponse;
			try {
				response = await run();
			} catch (error) {
				await named.failed(!!ctx.abortSignal?.aborted, ctx);
				throw error;
			}
			const { observation, result } = response;
			const warning = await named.finish(observation, ctx);
			if (warning) result.output.push({ type: "text", text: warning });
			publish(observation);
			return result;
		},
		async checkpoint() {
			if (locked || closed || ordinary.busy()) return;
			locked = true;
			try {
				await ordinary.checkpoint();
			} finally {
				locked = false;
				publish();
			}
		},
		async close() {
			closed = true;
			options.publish(id, null);
			await Promise.all([named.shutdown(), shells.close()]);
		},
	};
}

export function notebookTools(options: Options) {
	const states = new Map<ConversationId, ReturnType<typeof workshop>>();
	let closing = Promise.resolve();
	let epoch = 0;
	async function access(api: ToolExecutionApi, context: Context) {
		const generation = epoch;
		await options.authorize(api, context);
		return resolve(api, context, generation);
	}
	async function resolve(
		api: NotebookCaller,
		context: Context,
		generation: number,
	) {
		await closing;
		context.abortSignal?.throwIfAborted();
		if (epoch !== generation) throw new Error("Notebook session changed");
		const id = api.conversationId;
		const identity = JSON.stringify([api.env?.id, api.env?.cwd]);
		let state = states.get(id);
		if (state && state.identity !== identity) {
			if (state.busy() || state.named.name)
				throw new Error(
					"Notebook belongs to another environment; return there and close it first",
				);
			states.delete(id);
			closing = state.close();
			await closing;
			return resolve(api, context, generation);
		}
		if (!state) {
			state = workshop(options, id, identity);
			states.set(id, state);
		}
		return state;
	}
	const tools = (): HarnessTool[] => [
		defineTool({
			name: "exec",
			direct: true,
			callers: ["model"],
			replay: "unsafe",
			executionMode: "sequential",
			description: execSourceDescription(true, "\nGlobals: " + CELL_GLOBALS),
			parameters: obj({ code: described(str(), EXEC_CODE_DESCRIPTION) }),
			constrainedSampling: EXEC_CONSTRAINED_SAMPLING,
			outputLimits: CELL_OUTPUT_LIMITS,
			structuredOutputSchema: unknown(),
			async execute(args, api, context) {
				const state = await access(api, context);
				return state.exclusive(async () => {
					await Runtime.warmup();
					await state.named.verify(api, context);
					const { isolated } = parseExecSource(args.code, {
						allowIsolated: true,
					});
					const source = state.named.start(args.code, isolated);
					return state.capture(async () => {
						// A named rerun returns the saved cell, with its own options.
						const run = parseExecSource(source, { allowIsolated: true });
						return state.named.engine.execute(
							{
								code: run.code,
								isolated: run.isolated,
								yieldMs: run.yieldTimeMs ?? DEFAULT_EXEC_YIELD_MS,
								maxTokens: run.maxOutputTokens ?? DEFAULT_EXEC_OUTPUT_TOKENS,
							},
							api,
							context,
						);
					}, context);
				});
			},
		}),
		defineTool({
			name: "wait",
			direct: true,
			callers: ["model"],
			replay: "unsafe",
			executionMode: "sequential",
			description: WAIT_DESCRIPTION,
			parameters: obj({
				cell_id: str(),
				yield_time_ms: opt(int({ min: 0 })),
				max_tokens: opt(int({ min: 1, max: MAX_EXEC_OUTPUT_TOKENS })),
				terminate: opt(bool()),
			}),
			outputLimits: CELL_OUTPUT_LIMITS,
			structuredOutputSchema: unknown(),
			async execute(args, api, context) {
				const state = await access(api, context);
				return state.exclusive(async () => {
					await state.named.verify(api, context);
					const wait = {
						yieldMs: args.yield_time_ms ?? DEFAULT_WAIT_MS,
						...limit(args.max_tokens),
					};
					const { engine } = state.named;
					if (!engine.cells().some((cell) => cell.id === args.cell_id)) {
						const { allowShell, compactGuidelines: compact } =
							options.getConfig();
						return waitForShell(
							args.cell_id,
							allowShell && !args.terminate ? state.shells : undefined,
							{ ...wait, compact },
							api,
							context,
						);
					}
					state.named.running(args.cell_id);
					return state.capture(
						() =>
							engine.wait(
								args.cell_id,
								{ ...wait, terminate: args.terminate ?? false },
								api,
								context,
							),
						context,
					);
				});
			},
		}),
		defineNotebookTool(async (request, api, context) => {
			const state = await access(api, context);
			return state.exclusive(() => state.named.control(request, api, context));
		}),
	];
	return {
		tools,
		shells: (id: ConversationId) => states.get(id)?.shells,
		async status(id: ConversationId, context: Context) {
			const generation = epoch;
			const open = options.getHarness();
			if (!open || open.closing) throw new Error("Notebook session closed");
			const location = await open.location(conversationKey(id), context);
			const env = location && (await open.env(location, context));
			const caller = { conversationId: id, env };
			const state = await resolve(caller, context, generation);
			return state.exclusive(() =>
				state.named.control({ action: "status" }, caller, context),
			);
		},
		checkpoint: async (id: ConversationId) => states.get(id)?.checkpoint(),
		stop() {
			epoch++;
			closing = Promise.allSettled([
				closing,
				...Array.from(states.values(), (state) => state.close()),
			]).then(() => {});
			states.clear();
			return closing;
		},
	};
}
