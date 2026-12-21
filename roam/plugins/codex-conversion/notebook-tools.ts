import {
	bool,
	type Context,
	int,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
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
	type NotebookExecute,
} from "./notebook-actions.ts";
import {
	PsychoscriptNotebookClient,
	type NotebookToolResponse,
} from "./notebook-client.ts";
import type { NotebookView } from "./notebook-contract.ts";
import {
	createNamedNotebook,
	type NamedNotebook,
	type NotebookResponse,
} from "./notebook-named.ts";
import { notebookProfiles } from "./notebook-profiles.ts";
import { NotebookStorage } from "./notebook-storage.ts";
import { projectNotebook } from "./notebook-worker.ts";
import { ShellSessions } from "./shell/sessions.ts";

type Options = {
	getRuntime: () => WorkerRuntime;
	getHarness: () => OpenHarness | undefined;
	acquireShell: () => () => void;
	getConfig: () => { allowShell: boolean; yieldMs: number };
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

function workshop(options: Options, api: ToolExecutionApi, identity: string) {
	const id = api.conversationId;
	const open = options.getHarness();
	if (!open || open.closing) throw new Error("Notebook session closed");
	const runtime = options.getRuntime();
	const shells = new ShellSessions(
		options.getHarness,
		options.getRuntime,
		options.acquireShell,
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
				allowShell: () => options.getConfig().allowShell,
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
			return access(api, context);
		}
		if (!state) {
			state = workshop(options, api, identity);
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
				"Execute erasable TypeScript in the current Psychoscript notebook. Private isolated cells start from a checkpoint and save a candidate. Use notebook({}) for controls. Globals: text, content, image, audio, generatedImage, console.log, store, load, exit, tools, ALL_TOOLS.",
			parameters: obj({
				code: str(),
				isolated: opt(bool()),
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
								args.yieldMs ?? options.getConfig().yieldMs,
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
			description:
				"Wait for or terminate a running Psychoscript notebook cell.",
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
