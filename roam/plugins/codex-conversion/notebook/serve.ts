import { type Context, untilAborted } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Runtime } from "psychoscript";
import type { RoamFacetHost } from "../plugin.ts";
import { formatCellDiagnostic } from "../shared/cell-diagnostic.ts";
import {
	notebookItems,
	notebookProgram,
	removeNotebookItem,
	writeNotebookItem,
} from "../shared/notebook-file.ts";
import { NotebookSession, type NotebookView } from "./contract.ts";
import { readNotebook, writeNotebook } from "./files.ts";

const LOOK_MS = 2000;

/** Declares the notebook in a session with nothing else in it. */
async function problemIn(text: string, ctx: Context) {
	if (!text.trim()) return null;
	await Runtime.warmup();
	const session = Runtime.make({
		typescript: true,
		globals: () => ({}),
	}).experimental.session({ typescript: true });
	const loaded = await session.eval(notebookProgram(text), {
		typescript: true,
		...(ctx.abortSignal && { signal: ctx.abortSignal }),
	});
	return loaded.ok ? null : formatCellDiagnostic(loaded.error);
}

/** Serves the pane: what the project's notebook holds, and people's edits to it. */
export function serveNotebook(
	host: RoamFacetHost,
	{
		getHarness,
		shared,
	}: { getHarness: () => OpenHarness | undefined; shared: () => boolean },
) {
	async function envOf(conversation: ConversationKey, ctx: Context) {
		const open = getHarness();
		if (!open || open.closing) return;
		const location = await open.location(conversation, ctx);
		return location && open.env(location, ctx);
	}
	host.serve(
		NotebookSession,
		({ conversation }, _principal, _admitted, self) => {
			const view = self.writable<NotebookView | null>(null);
			let shown: string | undefined;
			async function look(ctx: Context) {
				const env = await envOf(conversation, ctx);
				if (!env) return;
				const text = await readNotebook(env, ctx);
				if (text !== shown) {
					const problem = await problemIn(text, ctx);
					shown = text;
					view.set({
						items: notebookItems(text).map(
							({ name, kind, usage, description, source }) => ({
								name,
								kind,
								usage,
								description,
								source,
							}),
						),
						problem,
						shared: shared(),
					});
				} else if (view.value && view.value.shared !== shared())
					view.set({ ...view.value, shared: shared() });
			}
			self.onLive(async (ctx) => {
				const timer = setInterval(
					() => void look(ctx).catch(() => {}),
					LOOK_MS,
				);
				try {
					await look(ctx).catch(() => {});
					await untilAborted(ctx);
				} finally {
					clearInterval(timer);
				}
			});
			async function change(
				name: string | null,
				was: string | null,
				next: (text: string) => string,
				ctx: Context,
			) {
				const env = await envOf(conversation, ctx);
				if (!env) throw new Error("This conversation has no folder.");
				const text = await readNotebook(env, ctx);
				const now = notebookItems(text).find((item) => item.name === name);
				if (name !== null && now?.source !== was) return false;
				await writeNotebook(env, next(text), ctx);
				await look(ctx);
				return true;
			}
			return {
				view: () => self.derive([view], ([value]) => value),
				save: ({ name, was, source }, ctx) =>
					change(
						name,
						was,
						(text) => writeNotebookItem(text, name, source),
						ctx,
					),
				remove: ({ name, was }, ctx) =>
					change(name, was, (text) => removeNotebookItem(text, name), ctx),
			};
		},
		{ admit: admitBySessionAccess(NotebookSession) },
	);
}
