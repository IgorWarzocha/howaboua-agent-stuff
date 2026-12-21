import {
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
import {
	NotebookSession,
	type NotebookView,
	type NotebookCell,
} from "./notebook-contract.ts";
import type { NamedNotebook, NotebookResponse } from "./notebook-named.ts";

// Named journals are owned by the notebook store. Private cells exist only
// while executing, so keep their bounded display history with that engine.
const journals = new WeakMap<NamedNotebook["engine"], NotebookCell[]>();

function privateCells(
	engine: NamedNotebook["engine"],
	live: ReturnType<NamedNotebook["engine"]["cells"]>,
	response?: NotebookResponse,
) {
	const cells = journals.get(engine)?.map((cell) => ({ ...cell })) ?? [];
	for (const { id, source } of live) {
		if (!cells.some((c) => c.id === id))
			cells.push({ id, source, output: "", status: "running" });
	}
	for (const cell of cells) {
		if (response && cell.id === response.cellId) {
			cell.output = [cell.output, response.text || response.errorText]
				.filter(Boolean)
				.join("\n");
			cell.status =
				response.kind === "terminated"
					? "terminated"
					: response.kind === "yielded"
						? "running"
						: response.errorText
							? "error"
							: "done";
		} else if (
			cell.status === "running" &&
			!live.some((row) => row.id === cell.id)
		) {
			cell.status = "interrupted";
		}
	}
	const recent = bounded(cells);
	journals.set(engine, recent);
	return recent;
}

export function projectNotebook(
	named: NamedNotebook,
	response?: NotebookResponse,
): NotebookView {
	const { engine, name } = named;
	const live = engine.cells();
	const cells =
		name === undefined
			? privateCells(engine, live, response)
			: bounded(
					named.cells.map((c, i) => ({
						id: String(i + 1),
						source: c.source,
						output: c.output,
						status: c.state,
					})),
				);
	return {
		name: name ?? null,
		bindings: engine.bindings().map(({ name, kind, type }) => ({
			name,
			kind,
			type,
			pinned: engine.pinned(name),
		})),
		cells: cells.map((cell) =>
			cell.status === "running" &&
			live.some(
				(row) => row.finished && (name !== undefined || row.id === cell.id),
			)
				? { ...cell, status: "uncollected" }
				: cell,
		),
	};
}

// The pane observes the agent's kernel. It never opens a session or reads a snapshot.
export function notebookProjection(host: FacetHost<PiRoamPrincipal>) {
	const views = new Map<ConversationId, NotebookView>();
	const listeners = new Map<ConversationId, Set<() => void>>();
	host.serve(
		NotebookSession,
		({ conversation }, _principal, _grant, self) => {
			const id = conversationId(conversation);
			const current = () => views.get(id) ?? null;
			const view = self.writable(current());
			const sync = () => view.set(current());
			self.open(
				async () => {
					const set = listeners.get(id) ?? new Set<() => void>();
					listeners.set(id, set);
					set.add(sync);
					sync();
					return set;
				},
				(set) => {
					set.delete(sync);
					if (!set.size) listeners.delete(id);
				},
			);
			return { view: () => self.derive([view], ([value]) => value) };
		},
		{ admit: admitBySessionAccess(NotebookSession) },
	);
	return {
		publish(id: ConversationId, view: NotebookView | null) {
			if (view) views.set(id, view);
			else views.delete(id);
			for (const sync of listeners.get(id) ?? []) sync();
		},
	};
}

// Bound the wire copy, not the execution log. Always retain running cells.
function bounded(history: NotebookCell[]): NotebookCell[] {
	const cells: NotebookCell[] = [];
	let remaining = 192 * 1024;
	const clip = (text: string) =>
		text.length > 16384 ? text.slice(0, 16384) + "…" : text;
	for (let i = history.length - 1; i >= 0; i--) {
		const c = history[i]!;
		if ((remaining <= 0 || cells.length >= 100) && c.status !== "running")
			continue;
		const source = clip(c.source),
			output = clip(c.output);
		remaining -= source.length + output.length;
		cells.push({
			id: c.id,
			status: c.status,
			source,
			output,
		});
	}
	return cells.reverse();
}
