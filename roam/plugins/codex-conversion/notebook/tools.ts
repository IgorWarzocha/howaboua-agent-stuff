import { WAIT_DESCRIPTION } from "../shared/tool-copy.ts";
import {
	bool,
	described,
	type Context,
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

function cellIsolation(code: string, isolated?: boolean) {
	const pragma = /^[^\S\n]*\/\/\s*@exec:[ \t]*([^\n]*)/.exec(code);
	if (!pragma) return isolated ?? false;
	const flag: unknown = JSON.parse(pragma[1] ?? "")?.isolated;
	if (flag === undefined) return isolated ?? false;
	if (typeof flag !== "boolean")
		throw new Error("@exec isolated must be boolean");
	if (isolated !== undefined && flag !== isolated)
		throw new Error("Conflicting isolated arguments");
	return flag;
}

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
			description:
				"Persistent erasable TypeScript. Controls: notebook({}). Globals: text, content, image, audio, generatedImage, console.log, store, load, exit, tools, ALL_TOOLS",
			parameters: obj({
				code: str(),
				isolated: opt(
					described(
						bool(),
						"Private session only. Run from checkpoint, save candidate. Loading candidate REPLACES live state",
					),
				),
				yieldMs: opt(int({ min: 100, max: 300000 })),
			}),
			structuredOutputSchema: unknown(),
			async execute(args, api, context) {
				const state = await access(api, context);
				return state.exclusive(async () => {
					await Runtime.warmup();
					await state.named.verify(api, context);
					const isolated = cellIsolation(args.code, args.isolated);
					const code = state.named.start(args.code, isolated);
					return state.capture(
						() =>
							state.named.engine.execute(
								code,
								isolated,
								args.yieldMs ?? 30_000,
								api,
								context,
							),
						context,
					);
				});
			},
		}),
		defineTool({
			name: "wait",
			direct: true,
			callers: ["model"],
			replay: "unsafe",
			description: WAIT_DESCRIPTION,
			parameters: obj({
				cellId: str(),
				yieldMs: opt(int({ min: 100, max: 300000 })),
				terminate: opt(bool()),
			}),
			structuredOutputSchema: unknown(),
			async execute(args, api, context) {
				const state = await access(api, context);
				return state.exclusive(async () => {
					await state.named.verify(api, context);
					state.named.running(args.cellId);
					return state.capture(
						() =>
							state.named.engine.wait(
								args.cellId,
								args.yieldMs ?? 10000,
								args.terminate ?? false,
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
