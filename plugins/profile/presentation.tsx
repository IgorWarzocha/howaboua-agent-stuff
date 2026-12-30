import { PI_WORKSPACE, type PersonId } from "@earendil-works/pi-roam/v1";
import {
	RowList,
	ValueRow,
	useLinks,
	useMe,
	useComponent,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { createElement, useMemo, type ReactNode } from "react";
import { Activity } from "./activity.tsx";
import { Comparisons, LanguageCards } from "./comparisons.tsx";
import { ProjectTable, RecentSessions } from "./history.tsx";
import {
	compact,
	integer,
	modelName,
	money,
	ranking,
	relative,
	streaks,
	tokens,
	type Ranking,
} from "./figures.ts";
import type { Snapshot } from "./profile.ts";
import { PersonPicture } from "./shared/roam-person-picture/picture.ts";
import s from "./profile.module.css";

function CollectionOff() {
	const links = useLinks();
	const pi = useWorkspace(PI_WORKSPACE, ["info"]);
	if (pi.kind !== "ready" || !pi.held.data.info.present) return null;
	const href = links.href(
		{ kind: "workspace", workspace: pi.held.data.info.workspace },
		{ kind: "settings" },
	);
	return (
		<RowList>
			<ValueRow
				label="Profile collection is off"
				value="Pi Settings"
				href={href}
			/>
		</RowList>
	);
}

type Props = {
	data: Snapshot;
	project: string;
	updating: boolean;
	onPick: (id: string) => void;
	publisher?: { name: string; person: PersonId };
	share?: ReactNode;
};

function Identity({
	data,
	project,
	onPick,
	updating,
	publisher,
	share,
}: Props) {
	const me = useMe();
	const Picture = useComponent(PersonPicture);
	const owner = publisher ?? (me?.kind === "person" ? me : undefined);
	const name = owner?.name ?? "";
	const initials = name
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => Array.from(word)[0])
		.join("")
		.toUpperCase();
	return (
		<header className={s["identity"]}>
			<div className={s["avatar"]} aria-hidden>
				{owner && Picture
					? createElement(Picture, { person: owner.person, fallback: initials })
					: initials}
			</div>
			<div className={s["name"]}>
				<h1 title={name}>{name}</h1>
				<select
					aria-label="Project"
					value={project}
					onChange={(e) => onPick(e.target.value)}
				>
					<option value="">All projects</option>
					{project && !data.projects.some((p) => p.id === project) && (
						<option value={project}>Current project</option>
					)}
					{data.projects
						.toSorted((a, b) => a.name.localeCompare(b.name))
						.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name}
							</option>
						))}
				</select>
			</div>
			<div className={s["actions"]}>
				{share}
				<div className={s["sync"]}>
					<strong>Pi profile</strong>
					<span
						title={data.asOf ? new Date(data.asOf).toLocaleString() : undefined}
						data-pending={updating}
					>
						{updating
							? "syncing"
							: data.asOf
								? "synced " + relative(data.asOf)
								: "not synced"}
					</span>
				</div>
			</div>
		</header>
	);
}

function Highlights({ data }: { data: Snapshot }) {
	const t = data.totals;
	const { current, best } = streaks(data.days);
	const total = t.reported + t.estimated + data.undatedCost;
	const label =
		data.undatedCost || (t.reported && t.estimated)
			? "Total cost"
			: t.reported
				? "Reported cost"
				: "Estimated cost";
	const reads = t.input + t.cacheRead + t.cacheWrite;
	const facts = [
		["Lifetime tokens", compact(tokens(t)), compact(t.output) + " output"],
		[
			"Cache read",
			reads ? ((100 * t.cacheRead) / reads).toFixed(1) + "%" : "—",
			compact(t.cacheRead) + " cached",
		],
		[
			label,
			money(total),
			data.indexed ? money(total / data.indexed, true) + " per session" : "—",
		],
		[
			"Current streak",
			integer(current) + (current === 1 ? " day" : " days"),
			integer(best) + " day record",
		],
	];
	return (
		<div className={s["highlights"]}>
			{facts.map(([label, value, note]) => (
				<div key={label}>
					<strong>{value}</strong>
					<span>{label}</span>
					<small>{note}</small>
				</div>
			))}
		</div>
	);
}

function Insights({
	data,
	ranked,
	scope,
}: {
	data: Snapshot;
	ranked: Ranking;
	scope: string;
}) {
	const model = ranked.models[0],
		tool = ranked.tools[0],
		project = scope
			? data.projects.find((p) => p.id === scope)
			: ranked.projects[0];
	const total = tokens(data.totals);
	const rows = [
		[
			"Most used model",
			model ? modelName(model.model) : "—",
			model && total
				? ((100 * tokens(model)) / total).toFixed(1) + "% of tokens"
				: "",
		],
		[
			scope ? "Project" : "Most active project",
			project?.name ?? "—",
			project
				? integer(project.sessions) +
					(project.sessions === 1 ? " session" : " sessions")
				: "",
		],
		[
			"Most called tool",
			tool?.name ?? "—",
			tool ? integer(tool.calls) + " calls" : "",
		],
		[
			"Subagents",
			integer(data.subagents),
			integer(data.totals.loops) + " failed tool loops",
		],
		[
			"Deepest thread",
			integer(data.deepest) + " messages",
			integer(data.totals.compactions) + " compactions",
		],
	];
	return (
		<section>
			<header>
				<h2>Insights</h2>
			</header>
			<div className={s["panel"]}>
				{rows.map(([key, value, note]) => (
					<div key={key} className={s["insight"]}>
						<span>{key}</span>
						<strong title={value}>{value}</strong>
						<span>{note}</span>
					</div>
				))}
			</div>
		</section>
	);
}

function Coverage({ data }: { data: Snapshot }) {
	return (
		<details className={s["coverage"]}>
			<summary>Collection details</summary>
			<p>
				{integer(data.complete)} complete at last scan ·{" "}
				{integer(data.indexed - data.complete)} partial ·{" "}
				{integer(data.sessions - data.indexed)} not indexed ·{" "}
				{integer(data.archived)} archived
			</p>
			{data.legacy > 0 && (
				<p>
					{integer(data.legacy)} sessions have older counts without the full
					breakdown.
				</p>
			)}
			<p>
				Archived projects keep the last recorded totals. Active time adds gaps
				of up to 30 minutes within each conversation. Parallel conversations can
				overlap.
			</p>
			<p>
				Language cards count word and phrase matches in all prompts. Rage counts
				replies with stronger signs of frustration, once per reply. The model is
				the one that responded most recently, not necessarily the reason for the
				reply.
			</p>
			<p>
				Daily activity uses UTC. The next daily sync is scheduled for{" "}
				{data.schedule.time} ({data.schedule.zone}).
			</p>
		</details>
	);
}

export function Dashboard(props: Props) {
	const { data } = props;
	const ranked = useMemo(() => ranking(data), [data]);
	if (!data.schedule.enabled) return <CollectionOff />;
	return (
		<article className={s["profile"]}>
			<Identity {...props} />
			<Highlights data={data} />
			<Activity data={data} />
			<Insights scope={props.project} data={data} ranked={ranked} />
			<Comparisons data={data} ranked={ranked} />
			<LanguageCards data={data} models={ranked.models} />
			{!props.project && (
				<ProjectTable projects={ranked.projects} onPick={props.onPick} />
			)}
			<RecentSessions sessions={data.recent} />
			<Coverage data={data} />
		</article>
	);
}
