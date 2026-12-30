import type { DecodedNoteMeta, NoteRow } from "./links.ts";

type Item = Pick<NoteRow, "id" | "space" | "title" | "path" | "noteType">;
interface Evidence {
	readonly id: string;
	readonly place: string;
	readonly name: string;
	readonly explicit: string;
	readonly categories: string[];
	readonly tags: string[];
	readonly labels: string[];
	readonly phrases: string[];
}

const generic =
	/^(?:me|myself|identity|people|members?|team|about|home|untitled|overview|summary|plans?|ideas?|thoughts?|meeting notes|user guides?|getting started|project updates?|weekly review|readme|notes?|index|logs?|links?|tasks?|todo|to do|inbox|documents?|pages?|files?|drafts?|archive|projects?|general|misc|bots?|agents?|personal|private|shared|default|reference|concept|moc|tags?|resources?|updates?|daily|how to|guide|guides|new|test|audio|image|widget|canvas)$/iu;
const filler = new Set(
	"a an and are as at be by for from how i in into is it my of on or our the their this to we what when where which who why with your using getting started new about".split(
		" ",
	),
);

function clean(value: string | undefined, explicit = false) {
	const raw = value?.trim() ?? "";
	const text = explicit
		? raw
		: raw.replace(/^#/u, "").replace(/[_-]+/gu, " ").replace(/\s+/gu, " ");
	if (
		!text ||
		text.length > 60 ||
		!/\p{L}/u.test(text) ||
		/[,;[\]{}\n]/u.test(text)
	)
		return "";
	return explicit ? text : text[0]!.toUpperCase() + text.slice(1);
}
function usable(value: string) {
	return value.length >= 3 && !generic.test(value);
}
function unique(values: readonly string[]) {
	return [...new Set(values.map((value) => clean(value)).filter(usable))];
}
const key = (s: string) => s.normalize("NFKC").toLowerCase();

// A bounded title scan, never body text. Keep contiguous phrases: dropping
// intervening words would invent subjects the author didn't actually name.
function phrasesOf(title: string) {
	const results: string[] = [];
	for (const part of title.split(/[·|:;,/!?–—]/u)) {
		const words = part.match(/[\p{L}\p{N}]+/gu)?.slice(0, 18) ?? [];
		for (let i = 0; i < words.length; i++) {
			const first = words[i]!;
			if (filler.has(key(first)) || !/[\p{L}]/u.test(first)) continue;
			for (let j = i + 1; j < Math.min(words.length, i + 4); j++) {
				const end = words[j]!;
				if (filler.has(key(end)) || !/[\p{L}]/u.test(end)) continue;
				const phrase = words.slice(i, j + 1);
				if (
					phrase.filter((word) => !filler.has(key(word)) && !generic.test(word))
						.length >= 2
				)
					results.push(phrase.join(" "));
			}
		}
	}
	return results;
}

// Generated names are ordinary Roam document names. A slash in the
// subtitle or skill name is not the start of a new source document.
function generatedTopic(path: string) {
	if (/(?:^|\/)dream:\s*\d{4}-\d\d-\d\d(?:\s*·|$)/iu.test(path))
		return "Dreams";
	if (/(?:^|\/)skill:\s*\S/iu.test(path)) return "Skills";
	return "";
}

// An ordinary single word before a separator can be a person's name.
// Prefer an actual phrase or a distinctive identifier (SDK, WebKit, etc.).
function clearLabel(section: string) {
	const words = section.trim().split(/\s+/u);
	if (words.length === 1)
		return /^(?:\p{Lu}{3,}|\p{L}*\p{Ll}\p{Lu}\p{L}+)$/u.test(section);
	return (
		words.length <= 4 &&
		words.filter((w) => !filler.has(key(w)) && !generic.test(w)).length >= 2
	);
}

function describe(item: Item, meta: DecodedNoteMeta): Evidence {
	const doc = item.id.startsWith("doc:");
	const path = doc
		? item.path.replace(/\.(?:md|markdown|txt)$/iu, "")
		: item.path;
	const parts = doc ? path.split("/") : [path];
	const name = parts.pop()!.trim();
	const fields = meta.properties;
	const explicit =
		clean(fields["topic"], true) || (doc ? generatedTopic(path) : "");
	const empty = {
		id: item.id,
		place: item.space,
		name: key(name),
		explicit,
		categories: [],
		tags: [],
		labels: [],
		phrases: [],
	};
	if (explicit || /^(?:me|identity|people|members)$/iu.test(name)) return empty;
	const categories = unique([
		fields["category"] ?? "",
		doc ? item.noteType : "",
		parts.at(-1) ?? "",
	]);
	// An index's tag inventory is not evidence for any of its subjects.
	const tags = meta.tags.length <= 5 ? unique(meta.tags) : [];
	const titles = [...new Set([name, item.title.trim()])].filter(usable);
	const labels: string[] = [];
	const phrases: string[] = [];
	for (const title of titles) {
		const sections = title.split(/\s+[·|–—-]\s+|:\s+/u);
		if (sections.length > 1) labels.push(...sections.filter(clearLabel));
		phrases.push(...phrasesOf(title));
	}
	return {
		...empty,
		categories,
		tags,
		labels: unique(labels),
		phrases: unique(phrases),
	};
}

// Count documents, not repeated words, tags or alternative names on one
// document. Infer weak subjects only across places and distinct named items.
function assignRepeated(
	rows: Evidence[],
	result: Map<string, string>,
	field: "categories" | "tags" | "labels" | "phrases",
) {
	const counts = new Map<
		string,
		{ label: string; places: Set<string>; names: Set<string>; ids: Set<string> }
	>();
	for (const row of rows) {
		if (result.has(row.id)) continue;
		for (const value of row[field]) {
			const id = key(value);
			const group = counts.get(id) ?? {
				label: value,
				places: new Set<string>(),
				names: new Set<string>(),
				ids: new Set<string>(),
			};
			if (value < group.label) group.label = value;
			group.places.add(row.place);
			group.names.add(row.name);
			group.ids.add(row.id);
			counts.set(id, group);
		}
	}
	const proposed = new Map<string, string[]>();
	for (const row of rows) {
		if (result.has(row.id)) continue;
		const matches = new Set<string>();
		for (const value of row[field]) {
			const group = counts.get(key(value))!;
			if (group.ids.size < 2) continue;
			if (
				(field === "phrases" || field === "labels") &&
				(group.places.size < 2 || group.names.size < 2)
			)
				continue;
			matches.add(group.label);
		}
		// A contained phrase isn't a competing subject. Otherwise a tie
		// is not a reason to prefer tag order or alphabetical order.
		const options = [...matches].filter(
			(a) =>
				![...matches].some(
					(b) => a !== b && (" " + key(b) + " ").includes(" " + key(a) + " "),
				),
		);
		if (options.length !== 1) continue;
		const label = options[0]!;
		const members = proposed.get(label) ?? [];
		members.push(row.id);
		proposed.set(label, members);
	}
	for (const [label, ids] of proposed)
		if (ids.length > 1) for (const id of ids) result.set(id, label);
}

export function assignTopics(
	items: readonly Item[],
	metadata: ReadonlyMap<string, DecodedNoteMeta>,
) {
	const rows = items.map((item) => describe(item, metadata.get(item.id)!));
	const topics = new Map<string, string>();
	for (const row of rows) if (row.explicit) topics.set(row.id, row.explicit);
	for (const field of ["categories", "tags", "labels", "phrases"] as const)
		assignRepeated(rows, topics, field);
	return topics;
}
