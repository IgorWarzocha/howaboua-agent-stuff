import type { InventoryRow } from "./access.ts";
import type { Counts, Schedule, Snapshot, Usage } from "./profile.ts";
import { add, blank, type Progress, usage } from "./totals.ts";

function tokens(value: Usage) {
	return value.input + value.output + value.cacheRead + value.cacheWrite;
}

type RankedModels = Map<string, { model: string; tokens: number }>;
type Project = Snapshot["projects"][number];
type Tool = Snapshot["tools"][number];

export function report(
	schedule: Schedule,
	inventory: readonly InventoryRow[],
	project: string,
	states: Map<string, Progress>,
	saved: ReadonlyMap<string, Progress> = new Map(),
): Snapshot {
	const today = new Date().toISOString().slice(0, 10);
	const projects = new Map<string, Project>();
	const rankings = new Map<string, RankedModels>();
	const days = new Map<string, Counts & { day: string }>();
	const models = new Map<
		string,
		Counts & { provider: string; model: string }
	>();
	const tools = new Map<string, Tool>();
	const totals = blank(),
		undated = { ...usage };
	const recent: Snapshot["recent"] = [];
	let longest = { project: "", durationMs: 0 };
	let indexed = 0,
		complete = 0,
		archived = 0,
		subagents = 0,
		sessions = 0,
		undatedCost = 0,
		deepest = 0,
		legacy = 0;
	function count(
		id: string,
		state: Progress | undefined,
		inArchive: boolean,
		item?: Project,
	) {
		sessions++;
		if (inArchive) archived++;
		const stored = state?.legacy ?? state;
		if (!stored?.conversations.length) return;
		indexed++;
		if (state?.legacy) legacy++;
		if (!state?.failed && !stored.failed && stored.next === 0) complete++;
		// Roam assigns the workspace UUIDv7 at creation. Model timestamps can
		// predate it; retain lifetime counts without inventing activity days.
		const created =
			id[14] === "7"
				? Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
				: 0;
		const firstDay = new Date(created).toISOString().slice(0, 10);
		const session = blank();
		const seenDays = new Set<string>(),
			seenModels = new Set<string>(),
			seenTools = new Set<string>();
		let latest = "",
			latestAt = 0;
		const ranking: RankedModels | undefined = item
			? (rankings.get(item.id) ?? new Map())
			: undefined;
		for (const conversation of stored.conversations) {
			if (conversation.subagent) subagents++;
			const dated = blank();
			for (const { name, calls, errors } of conversation.tools) {
				const tool = tools.get(name) ?? {
					name,
					calls: 0,
					errors: 0,
					sessions: 0,
				};
				tool.calls += calls;
				tool.errors += errors;
				if (!seenTools.has(name)) tool.sessions++;
				seenTools.add(name);
				tools.set(name, tool);
			}
			for (const { day, model, provider, counts } of conversation.rows) {
				// A v1 row knows its model calls and replies, but not its opening prompts.
				const measured = state?.legacy
					? { ...counts, messages: counts.answers + counts.replies }
					: counts;
				if (day >= firstDay && day <= today) {
					const daily = days.get(day) ?? { day, ...blank() };
					add(daily, measured);
					if (!seenDays.has(day)) daily.sessions++;
					seenDays.add(day);
					days.set(day, daily);
				}
				add(dated, measured);
				if (!model) continue;
				const key = JSON.stringify([provider, model]);
				const byModel = models.get(key) ?? { provider, model, ...blank() };
				add(byModel, measured);
				if (!seenModels.has(key)) byModel.sessions++;
				seenModels.add(key);
				models.set(key, byModel);
				if (
					"last" in counts &&
					typeof counts.last === "number" &&
					counts.last >= latestAt
				) {
					latestAt = counts.last;
					latest = model;
				}
				if (ranking) {
					const value = ranking.get(key) ?? { model, tokens: 0 };
					value.tokens += tokens(counts);
					ranking.set(key, value);
				}
			}
			add(session, dated);
			deepest = Math.max(deepest, dated.messages);
			const ledger = conversation.ledger;
			if (ledger) {
				for (const key of [
					"input",
					"output",
					"cacheRead",
					"cacheWrite",
				] as const) {
					const residual = Math.max(0, ledger[key] - dated[key]);
					undated[key] += residual;
					session[key] += residual;
				}
				undatedCost += Math.max(
					0,
					ledger.cost - dated.reported - dated.estimated,
				);
			}
		}

		session.sessions = 1;
		add(totals, session);
		if (session.activeMs > longest.durationMs)
			longest = { project: item?.name ?? "", durationMs: session.activeMs };
		if (!item || !ranking) return;
		rankings.set(item.id, ranking);
		add(item, { ...session, sessions: 0 });
		item.tokens += tokens(session);
		if (session.last)
			recent.push({
				project: item.name,
				model: latest,
				modelCount: seenModels.size,
				updated: session.last,
				messages: session.messages,
				tokens: tokens(session),
				tools: session.tools,
				durationMs: session.activeMs,
			});
	}
	for (const row of inventory) {
		const item = projects.get(row.project) ?? {
			id: row.project,
			name: row.name,
			topModel: "",
			modelCount: 0,
			tokens: 0,
			...blank(),
		};
		item.sessions++;
		projects.set(row.project, item);
		if (project && row.project !== project) continue;
		count(row.session, states.get(row.session), row.archived, item);
	}
	for (const [id, state] of saved) count(id, state, true);
	for (const [id, ranking] of rankings) {
		const item = projects.get(id);
		if (!item) continue;
		item.modelCount = ranking.size;
		item.topModel =
			[...ranking.values()].sort((a, b) => b.tokens - a.tokens)[0]?.model ?? "";
	}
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
		deepest,
		longest,
		legacy,
		recent: recent.sort((a, b) => b.updated - a.updated).slice(0, 15),
	};
}
