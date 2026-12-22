import { randomBytes, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type {
	Agent,
	ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import { CellOutput, visibleText } from "../runtime/cell-output.ts";
import { adaptiveWaitMs } from "../shared/exec-source.ts";
import { formatCellDiagnostic } from "../shared/cell-diagnostic.ts";
import { CellTools, type CellToolSettings } from "../runtime/cell-tools.ts";
import {
	type ActiveCell,
	cellResult,
	limit,
	waitForCell,
} from "../runtime/psychoscript-cell.ts";
import { NotebookKernel } from "./kernel.ts";
import { NotebookManagement } from "./management.ts";
import type { NotebookEngine, NotebookResponse } from "./named.ts";
import type {
	NotebookCaller,
	NotebookExecute,
	NotebookRequest,
} from "./actions.ts";
import type { notebookProfiles } from "./profiles.ts";
import type { NotebookStorage } from "./storage.ts";
import type { ShellSessions } from "../shell/sessions.ts";

export type NotebookToolResponse = {
	result: ReturnType<typeof cellResult>;
	observation: NotebookResponse;
};
type Execution = ActiveCell & {
	source: string;
	isolated: boolean;
	candidate?: string;
};
type Options = {
	storage: NotebookStorage;
	profiles: ReturnType<typeof notebookProfiles>;
	shells: ShellSessions;
	getConfig: () => CellToolSettings;
	authorize: (
		api: ToolExecutionApi,
		ctx: Context,
	) => Promise<{ callable: Agent["callable"]; allowAudio: boolean }>;
	control: NotebookExecute;
	name: () => string | undefined;
	publish: () => void;
};

export class PsychoscriptNotebookClient implements NotebookEngine {
	readonly #options: Options;
	readonly #pending = new Map<string, Execution>();
	readonly #kernel: NotebookKernel;
	readonly #management: NotebookManagement;
	#closing = false;
	constructor(options: Options, named: boolean, initial?: string) {
		this.#options = options;
		const current = (key?: string) => {
			if (key) return this.#pending.get(key.slice(0, key.lastIndexOf(":")));
			// Namespace enumeration/resolution happens outside host calls. Invocation
			// itself always rechecks identity and routes by the caller's run id.
			return Array.from(this.#pending.values()).findLast(
				(cell) => !cell.finished,
			);
		};
		this.#kernel = new NotebookKernel(options.storage, current, named, initial);
		this.#management = new NotebookManagement(
			this.#kernel,
			options.profiles,
			() =>
				this.cells()
					.filter((cell) => !cell.finished)
					.map((cell) => cell.id),
		);
	}
	cells() {
		return Array.from(
			this.#pending.values(),
			({ id, source, isolated, finished }) => ({
				id,
				source,
				isolated,
				finished,
			}),
		);
	}
	bindings() {
		return this.#kernel.bindings();
	}
	pinned(name: string) {
		return this.#kernel.pinned.has(name);
	}
	busy() {
		return this.#pending.size > 0;
	}
	snapshot() {
		return this.#kernel.snapshot();
	}
	async checkpoint() {
		if (!this.#kernel.named && this.#kernel.dirty && !this.busy())
			await this.#kernel.checkpoint();
	}
	async shutdown() {
		this.#closing = true;
		const pending = [...this.#pending.values()];
		for (const cell of pending) cell.controller.abort();
		await Promise.allSettled(pending.map((c) => c.done));
		this.#pending.clear();
		await this.#kernel.recoverOnShutdown();
	}
	async control(
		request: NotebookRequest,
		api: NotebookCaller,
		context: Context,
	) {
		if (this.#closing) throw new Error("Notebook closed");
		if (
			this.busy() &&
			!["list", "status", "diagnostics"].includes(request.action)
		)
			throw new Error("Collect the running cells first");
		return this.#management.control(request, api, context);
	}
	async execute(
		{
			code: source,
			isolated,
			yieldMs,
			maxTokens,
		}: Parameters<NotebookEngine["execute"]>[0],
		api: ToolExecutionApi,
		context: Context,
	) {
		const { callable, allowAudio } = await this.#options.authorize(
			api,
			context,
		);
		context.abortSignal?.throwIfAborted();
		if (this.#closing) throw new Error("Notebook closed");
		const id = randomUUID();
		const tools = new CellTools(
			this.#options.getConfig,
			this.#options.shells,
			source,
			this.#options.control,
		);
		tools.attach(api, context, callable);
		const cell: Execution = {
			id,
			source,
			tools,
			isolated,
			controller: new AbortController(),
			outputs: new CellOutput(),
			maxTokens,
			waits: 0,
			done: Promise.resolve(),
			exited: false,
			evaluating: false,
			finished: false,
		};
		cell.tools.leave = () => {
			cell.exited = true;
			cell.controller.abort();
		};
		this.#pending.set(id, cell);
		this.#options.publish();
		cell.done = this.#run(cell, {
			conversationId: api.conversationId,
			env: api.env,
		});
		return this.#observe(cell, yieldMs, context, allowAudio);
	}
	async wait(
		id: string,
		{ yieldMs, maxTokens, terminate }: Parameters<NotebookEngine["wait"]>[1],
		api: ToolExecutionApi,
		context: Context,
	) {
		const { callable, allowAudio } = await this.#options.authorize(
			api,
			context,
		);
		const cell = this.#pending.get(id);
		if (!cell || this.#closing) throw new Error("Unknown cell_id: " + id);
		cell.tools.attach(api, context, callable);
		if (terminate && !cell.finished) cell.controller.abort();
		return this.#observe(
			cell,
			adaptiveWaitMs(yieldMs, cell.waits),
			context,
			allowAudio,
			maxTokens,
		);
	}
	async #observe(
		cell: Execution,
		ms: number,
		ctx: Context,
		allowAudio: boolean,
		maxTokens?: number,
	): Promise<NotebookToolResponse> {
		let finished: boolean;
		try {
			finished = await waitForCell(cell, ms, ctx);
		} catch (error) {
			this.#pending.delete(cell.id);
			throw error;
		}
		if (finished) {
			this.#pending.delete(cell.id);
			if (!this.busy()) {
				try {
					await this.#kernel.recoverOnShutdown();
				} catch {
					cell.error ??=
						"Could not save notebook recovery state; side effects may have occurred";
				}
			}
		} else cell.waits++;
		const name = this.#options.name() ?? "default";
		const result = cellResult(cell, finished, allowAudio, {
			compact: this.#options.getConfig().compactGuidelines,
			notebook: name + (cell.isolated ? ":isolated" : ""),
			...limit(maxTokens),
		});
		const terminated = cell.controller.signal.aborted && !cell.exited;
		const { text } = result.structuredOutput;
		if (finished && cell.candidate) {
			const message =
				"Isolated candidate saved: " +
				cell.candidate +
				". Load it to replace the live session.";
			result.output.push({ type: "text", text: message });
			result.structuredOutput.text += "\n" + message;
		}
		return {
			result,
			observation: {
				cellId: cell.id,
				kind: !finished ? "yielded" : terminated ? "terminated" : "result",
				text,
				...(cell.error ? { errorText: visibleText(cell.error) } : {}),
			},
		};
	}
	async #run(cell: Execution, caller: NotebookCaller) {
		const others = () =>
			Array.from(this.#pending.values()).some(
				(other) => other !== cell && !other.isolated && !other.finished,
			);
		const signal = cell.controller.signal;
		try {
			const heap = await this.#kernel.prepare(cell.isolated, others);
			signal.throwIfAborted();
			cell.tools.pin(heap.aliases);
			cell.evaluating = true;
			try {
				const outcome = await heap.session.eval(cell.source, {
					runId: cell.id,
					signal,
					typescript: true,
					bindings: { ALL_TOOLS: cell.tools.contracts() },
				});
				if (!outcome.ok && !cell.exited && outcome.error.kind !== "Exit")
					cell.error = formatCellDiagnostic(outcome.error);
			} catch (error) {
				if (!cell.exited) throw error;
			} finally {
				cell.evaluating = false;
				if (!cell.isolated) await this.#kernel.settled(heap, others);
			}
			if (
				cell.isolated &&
				!cell.error &&
				(!signal.aborted || cell.exited) &&
				!this.#closing
			) {
				const name = "candidate-" + randomBytes(4).toString("hex");
				const snapshot = await this.#kernel.profile(heap);
				if (this.#closing || (signal.aborted && !cell.exited)) return;
				await this.#management.profiles.write(
					"candidate",
					name,
					snapshot,
					caller,
					BACKGROUND_CONTEXT,
				);
				cell.candidate = name;
			}
		} catch (error) {
			cell.error = error instanceof Error ? error.message : String(error);
		} finally {
			if (signal.aborted && !cell.exited)
				cell.error = "Cell cancelled; side effects may have occurred";
			cell.finished = true;
			this.#options.publish();
		}
	}
}
