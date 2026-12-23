import type { Context } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { Runtime } from "psychoscript";
import type { PsychoscriptStore } from "../runtime/psychoscript-store.ts";
import { formatCellDiagnostic } from "../shared/cell-diagnostic.ts";
import { NOTEBOOK_FILE, notebookProgram } from "../shared/notebook-file.ts";
import {
	type NotebookData,
	readNotebook,
	readNotebookData,
	saveNotebookData,
} from "./files.ts";

type Env = NonNullable<ToolExecutionApi["env"]>;

/** The project notebook as one chat's session has it. */
export class LoadedNotebook {
	#text: string | undefined;
	#problem: string | undefined;
	#data: NotebookData = {};

	/**
	 * Declares what changed since the last cell. A broken file keeps the last
	 * working declarations. Answers what the agent should know about it.
	 */
	async refresh(
		session: Runtime.Session,
		store: PsychoscriptStore,
		env: Env,
		ctx: Context,
	): Promise<string | undefined> {
		let text: string;
		try {
			text = await readNotebook(env, ctx);
			this.#data = await readNotebookData(env, ctx);
			const own = store.dirty ? store.snapshot() : {};
			store.hydrate({ ...store.snapshot(), ...this.#data, ...own });
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			return error instanceof Error ? error.message : String(error);
		}
		if (text === this.#text) return this.#problem;
		this.#text = text;
		this.#problem = undefined;
		if (!text.trim()) return;
		// No cell is active here, so nothing in the file can call a tool while it loads.
		const loaded = await session.eval(notebookProgram(text), {
			runId: "notebook",
			typescript: true,
			...(ctx.abortSignal && { signal: ctx.abortSignal }),
		});
		if (!loaded.ok)
			this.#problem =
				NOTEBOOK_FILE +
				" did not load, so its last working version stays in use. Fix it: " +
				formatCellDiagnostic(loaded.error);
		return this.#problem;
	}

	async save(store: PsychoscriptStore, env: Env, ctx: Context) {
		const after = store.snapshot();
		await saveNotebookData(env, this.#data, after, ctx);
		this.#data = after;
	}
}
