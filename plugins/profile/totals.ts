import {
	arr,
	bool,
	int,
	nul,
	obj,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { InventoryRow } from "./access.ts";
import { Counts, type Schedule, type Snapshot } from "./profile.ts";
import { Bookmark, type MetricBatch, Ledger, ToolCount } from "./metrics.ts";

const Dimension = obj({
	day: str(),
	provider: str(),
	model: str(),
	counts: Counts,
});
const Conversation = obj({
	id: int(),
	bookmark: Bookmark,
	subagent: bool(),
	rows: arr(Dimension),
	tools: arr(ToolCount),
	ledger: union([Ledger, nul()]),
});
type Conversation = Static<typeof Conversation>;
export const Progress = obj({
	seq: int(),
	start: int(),
	next: int(),
	conversations: arr(Conversation),

	failed: bool(),
});
export type Progress = Static<typeof Progress>;
export function empty(): Progress {
	return {
		seq: -1,
		start: -1,
		next: 0,
		conversations: [],

		failed: false,
	};
}
const usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	reported: 0,
	estimated: 0,
};
const zero = {
	...usage,
	answers: 0,
	tools: 0,
	errors: 0,
	loops: 0,
	compactions: 0,
	replies: 0,
	rage: 0,
	repeat: 0,
	courtesy: 0,
	afterError: 0,
	rageAfterError: 0,
};
const keys = Object.keys(zero) as (keyof Counts)[];
function add(target: typeof zero, delta: Partial<Counts>) {
	for (const key of keys) target[key] += delta[key] ?? 0;
}
function mergeTools(map: Map<string, ToolCount>, rows: readonly ToolCount[]) {
	for (const { name, calls, errors } of rows) {
		const old = map.get(name);
		map.set(name, {
			name,
			calls: calls + (old?.calls ?? 0),
			errors: errors + (old?.errors ?? 0),
		});
	}
}

export function advance(
	state: Progress,
	id: number,
	batch: MetricBatch,
	seq: number,
	person: string,
): Progress {
	const old = state.conversations.find((row) => row.id === id);
	const rows = new Map<string, Static<typeof Dimension>>();
	const tools = new Map<string, ToolCount>();
	for (const row of old?.rows ?? [])
		rows.set(JSON.stringify([row.day, row.provider, row.model]), row);
	for (const delta of [
		...batch.models,
		...batch.people.filter((row) => row.person === person),
	]) {
		const { day, provider, model } = delta;
		const key = JSON.stringify([day, provider, model]);
		const counts = { ...zero, ...rows.get(key)?.counts };
		add(counts, delta);
		rows.set(key, { day, provider, model, counts });
	}
	mergeTools(tools, old?.tools ?? []);
	mergeTools(tools, batch.tools);
	const conversation = {
		id,
		bookmark: { through: batch.through, context: batch.context },
		subagent: batch.subagent,
		rows: [...rows.values()],
		tools: [...tools.values()],
		ledger: batch.ledger ?? old?.ledger ?? null,
	};
	return {
		...state,
		failed: false,
		start: state.next === 0 ? seq : state.start,
		next: batch.complete ? id + 1 : id,
		conversations: [
			...state.conversations.filter((row) => row.id !== id),
			conversation,
		],
	};
}

export function report(
	schedule: Schedule,
	inventory: readonly InventoryRow[],
	project: string,
	states: Map<string, Progress>,
	saved: readonly Progress[] = [],
): Snapshot {
	const projects = new Map<
		string,
		{ id: string; name: string; sessions: number }
	>();
	const days = new Map<string, typeof zero & { day: string }>();
	const models = new Map<
		string,
		typeof zero & { provider: string; model: string }
	>();
	const tools = new Map<string, ToolCount>();
	const totals = { ...zero },
		undated = { ...usage };
	let indexed = 0,
		complete = 0,
		archived = 0,
		subagents = 0,
		sessions = 0,
		undatedCost = 0;
	function include(conversation: Conversation) {
		if (conversation.subagent) subagents++;
		mergeTools(tools, conversation.tools);
		const dated = { ...zero };
		for (const { day, model, provider, counts } of conversation.rows) {
			const key = JSON.stringify([provider, model]);
			const daily = days.get(day) ?? { day, ...zero };
			const byModel = models.get(key) ?? { provider, model, ...zero };
			add(daily, counts);
			add(byModel, counts);
			add(dated, counts);
			days.set(day, daily);
			models.set(key, byModel);
		}
		add(totals, dated);
		const ledger = conversation.ledger;
		if (!ledger) return;
		for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const)
			undated[key] += Math.max(0, ledger[key] - dated[key]);
		undatedCost += Math.max(0, ledger.cost - dated.reported - dated.estimated);
	}
	function count(state: Progress | undefined, inArchive: boolean) {
		sessions++;
		if (inArchive) archived++;
		if (!state?.conversations.length) return;
		indexed++;
		if (!state.failed && state.next === 0) complete++;
		for (const conversation of state.conversations) include(conversation);
	}
	for (const row of inventory) {
		const item = projects.get(row.project) ?? {
			id: row.project,
			name: row.name,
			sessions: 0,
		};
		item.sessions++;
		projects.set(row.project, item);
		if (project && row.project !== project) continue;
		count(states.get(row.session), row.archived);
	}
	for (const state of saved) count(state, true);
	add(totals, undated);
	return {
		schedule,
		projects: [...projects.values()],
		asOf: 0,
		indexed,
		complete,
		archived,
		subagents,
		sessions,
		days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
		models: [...models.values()],
		tools: [...tools.values()],
		totals,
		undated,
		undatedCost,
	};
}
