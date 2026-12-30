import {
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type {
	ConversationRecord,
	EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import { classify, blankLanguage } from "./language.ts";
import type {
	Bookmark,
	Carry,
	MetricBatch,
	Ledger,
	ModelDay,
	PersonDay,
	ToolCount,
} from "./metrics.ts";

function checkFields(value: unknown): asserts value is Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Invalid usage document");
}

function amount(n: unknown): number {
	if (typeof n !== "number" || !Number.isFinite(n) || n < 0)
		throw new Error("Invalid usage amount");
	return n;
}

// Durable starts pi.usage afresh on forks. Its cumulative cost does not preserve per-call billing provenance.
export function ledgerOf(value: unknown): Ledger {
	checkFields(value);
	const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	for (const bucket of [value["models"], value["tools"]]) {
		checkFields(bucket);
		for (const usage of Object.values(bucket)) {
			checkFields(usage);
			for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const)
				total[key] += amount(usage[key]);
			const cost = usage["cost"];
			checkFields(cost);
			total.cost += amount(cost["total"]);
		}
	}
	return total;
}

function human(entry: EntryRecord | undefined) {
	if (entry?.kind !== INPUT_ENTRY) return;
	const author = inputAuthor(entry);
	const message = entry.model?.[0];
	if (
		author?.kind !== "person" ||
		message?.role !== "user" ||
		typeof message.content === "string"
	)
		return;
	const said = saidParts(message.content, entry)
		.map((part) => (part.type === "text" ? part.text : ""))
		.join(" ")
		.trim();
	const text = said.toLowerCase().replace(/\s+/gu, " ");
	if (text)
		return { person: author.person, text, said, timestamp: message.timestamp };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type State = Mutable<Carry>;
type Human = NonNullable<ReturnType<typeof human>>;

function prompt(
	rows: Map<string, Mutable<PersonDay>>,
	state: State,
	day: string,
	current: Human,
	previous: Human | undefined,
) {
	const { person, text } = current;
	const { provider, model } = state;
	const key = JSON.stringify([day, person, provider, model]);
	const row = rows.get(key) ?? {
		day,
		person,
		provider,
		model,
		first: 0,
		last: 0,
		activeMs: 0,
		prompts: 0,
		language: blankLanguage(),
		replies: 0,
		rage: 0,
		repeat: 0,
		courtesy: 0,
		afterError: 0,
		rageAfterError: 0,
	};
	touch(row, state, current.timestamp);
	row.prompts++;
	classify(row.language, current.said);
	rows.set(key, row);
	if (!model) return;
	const rage =
		/\b(?:fuck(?:ing|ed|s)?|shit|bullshit|damn(?:ed)?|wtf|ffs|for god's sake|how many times)\b|[!?]{3}/u.test(
			text,
		);
	row.replies++;
	if (rage) row.rage++;
	if (previous?.person === person && previous.text === text) row.repeat++;
	if (/\b(?:please|thanks|thank you|thx|cheers)\b/u.test(text)) row.courtesy++;
	if (state.lastError) {
		row.afterError++;
		if (rage) row.rageAfterError++;
	}
}

function result(
	tools: Map<string, Mutable<ToolCount>>,
	row: Mutable<ModelDay>,
	state: State,
	name: string,
	error: boolean,
) {
	const tool = tools.get(name) ?? { name, calls: 0, errors: 0 };
	tools.set(name, tool);
	tool.calls++;
	row.tools++;
	if (error) {
		tool.errors++;
		row.errors++;
		state.lastError = true;
		state.failures = state.failedTool === name ? state.failures + 1 : 1;
		state.failedTool = name;
		if (state.failures === 2) row.loops++;
	} else {
		state.failedTool = "";
		state.failures = 0;
	}
}

// Ignore idle gaps over 30 minutes, as in Pi Profile. Concurrent conversations may overlap.
function touch(
	row: { first: number; last: number; activeMs: number },
	context: State,
	time: number,
) {
	if (!row.first || time < row.first) row.first = time;
	row.last = Math.max(row.last, time);
	const gap = time - context.last;
	if (context.last && gap > 0 && gap <= 1_800_000) row.activeMs += gap;
	context.last = Math.max(context.last, time);
}
function utcDay(timestamp: number) {
	return new Date(timestamp).toISOString().slice(0, 10);
}

export function scan(
	record: ConversationRecord,
	bookmark: Bookmark,
	entries: readonly EntryRecord[],
	previous: EntryRecord | undefined,
	complete: boolean,
	ledger: Ledger | null,
	owner: string,
): MetricBatch {
	const context = { ...bookmark.context };
	const models = new Map<string, Mutable<ModelDay>>();
	const people = new Map<string, Mutable<PersonDay>>();
	const tools = new Map<string, Mutable<ToolCount>>();
	let through = bookmark.through;
	let prior: Human | undefined;
	for (const entry of entries) {
		if (
			entry.conversationId !== record.id ||
			entry.id <= (record.parent?.at ?? 0) ||
			entry.id <= through
		)
			continue;
		through = entry.id;
		const message = entry.model?.[0];
		if (!message) continue;
		const person = human(entry);
		if (person) {
			if (person.person === owner) {
				if (
					!prior &&
					previous?.id === context.previous &&
					previous.conversationId === record.id
				)
					prior = human(previous);
				prompt(people, context, utcDay(message.timestamp), person, prior);
			}
			prior = person;
			context.previous = entry.id;
			context.lastError = false;
			context.failedTool = "";
			context.failures = 0;
			continue;
		}
		const answer =
			entry.kind === "pi.assistant" && message.role === "assistant"
				? message
				: undefined;
		const tool =
			entry.kind === "pi.tool-result" && message.role === "toolResult"
				? message
				: undefined;
		if (!answer && !tool && entry.kind !== "pi.compaction") continue;
		const day = utcDay(message.timestamp);
		if (answer) {
			context.provider = answer.provider;
			context.model = answer.model;
		}
		const { provider, model } = context;
		const key = JSON.stringify([day, provider, model]);
		const row = models.get(key) ?? {
			day,
			provider,
			model,
			first: 0,
			last: 0,
			activeMs: 0,
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			reported: 0,
			estimated: 0,
			answers: 0,
			tools: 0,
			errors: 0,
			loops: 0,
			compactions: 0,
		};
		touch(row, context, message.timestamp);
		if (answer) {
			const { input, output, cacheRead, cacheWrite, cost } = answer.usage;
			row.answers++;
			row.input += input;
			row.output += output;
			row.cacheRead += cacheRead;
			row.cacheWrite += cacheWrite;
			row[cost.totalFromProvider ? "reported" : "estimated"] += cost.total;
		} else if (tool) result(tools, row, context, tool.toolName, tool.isError);
		else row.compactions++;
		models.set(key, row);
	}
	return {
		through,
		subagent: record.owner !== undefined,
		complete,
		context,
		models: [...models.values()],
		people: [...people.values()],
		tools: [...tools.values()],
		ledger,
	};
}
