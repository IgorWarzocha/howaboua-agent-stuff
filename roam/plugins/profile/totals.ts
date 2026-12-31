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
import { blankLanguage, addLanguage } from "./language.ts";
import { Counts, CountsV1 } from "./profile.ts";
import {
	Bookmark,
	BookmarkV1,
	type MetricBatch,
	Ledger,
	ToolCount,
} from "./metrics.ts";

// Keep the original table shape so saved counts remain visible during reindex and while archived.
const DimensionV1 = obj({
	day: str(),
	provider: str(),
	model: str(),
	counts: CountsV1,
});
const ConversationV1 = obj({
	id: int(),
	bookmark: BookmarkV1,
	subagent: bool(),
	rows: arr(DimensionV1),
	tools: arr(ToolCount),
	ledger: union([Ledger, nul()]),
});

export const ProgressV1 = obj({
	seq: int(),
	start: int(),
	next: int(),
	conversations: arr(ConversationV1),
	failed: bool(),
});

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

export const Progress = obj({
	legacy: union([ProgressV1, nul()]),
	seq: int(),
	start: int(),
	next: int(),
	conversations: arr(Conversation),
	failed: bool(),
});
export type Progress = Static<typeof Progress>;
export function empty(): Progress {
	return {
		legacy: null,
		seq: -1,
		start: -1,
		next: 0,
		conversations: [],
		failed: false,
	};
}
export const usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	reported: 0,
	estimated: 0,
};
const zero = {
	...usage,
	sessions: 0,
	prompts: 0,
	messages: 0,
	activeMs: 0,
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
export function blank(): Counts {
	return { ...zero, first: 0, last: 0, language: blankLanguage() };
}
const keys = Object.keys(zero) as (keyof typeof zero)[];
export function add(target: Counts, delta: Partial<Counts>) {
	for (const key of keys) target[key] += delta[key] ?? 0;
	if (delta.first && (!target.first || delta.first < target.first))
		target.first = delta.first;
	if (delta.last) target.last = Math.max(target.last, delta.last);
	if (delta.language) addLanguage(target.language, delta.language);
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
		const counts = blank();
		const oldRow = rows.get(key);
		if (oldRow) add(counts, oldRow.counts);
		add(counts, delta);
		counts.messages = counts.prompts + counts.answers;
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
