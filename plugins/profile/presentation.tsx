import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	useLinks,
	useWorkspace,
	PickRow,
	RowHeading,
	RowList,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Counts, Snapshot, Usage } from "./profile.ts";
import { ActivityCalendar } from "./activity.tsx";
import styles from "./profile.module.css";

const number = new Intl.NumberFormat();
const usd = new Intl.NumberFormat(undefined, {
	style: "currency",
	currency: "USD",
	maximumFractionDigits: 4,
});
const dateTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});
const sections = ["Overview", "Models", "Tools", "Days (UTC)"].map((value) => ({
	value,
	label: value,
}));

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

export function Dashboard({
	data,
	project,
	updating,
	onPick,
}: {
	data: Snapshot;
	project: string;
	updating: boolean;
	onPick: (project: string) => void;
}) {
	const [section, setSection] = useState("Overview");
	if (!data.schedule.enabled) return <CollectionOff />;
	const projects = data.projects
		.toSorted((a, b) => a.name.localeCompare(b.name))
		.map(({ id, name, sessions }) => ({
			value: id,
			label: name + " (" + number.format(sessions) + ")",
		}));
	return (
		<>
			<RowList>
				<PickRow
					label="Project"
					value={project}
					placeholder="Current project"
					options={[{ value: "", label: "All projects" }, ...projects]}
					onPick={onPick}
				/>
				<PickRow
					label="Activity"
					value={section}
					options={sections}
					onPick={setSection}
				/>
				<ValueRow
					label={updating ? "Updating" : "Last updated"}
					value={data.asOf ? dateTime.format(data.asOf) : "Not yet indexed"}
				/>
			</RowList>
			{section === "Overview" ? (
				<Overview data={data} />
			) : (
				<Breakdown data={data} section={section} />
			)}
		</>
	);
}

function Overview({ data }: { data: Snapshot }) {
	const t = data.totals;
	return (
		<>
			<ActivityCalendar days={data.days} />
			<RowList>
				<Rage counts={t} />
			</RowList>
			<RowHeading>Sessions</RowHeading>
			<RowList>
				<ValueRow
					label="Indexed"
					value={
						number.format(data.indexed) + " of " + number.format(data.sessions)
					}
				/>
				<ValueRow
					label="Not indexed"
					value={number.format(data.sessions - data.indexed)}
				/>
				<ValueRow
					label="Partially indexed"
					value={number.format(data.indexed - data.complete)}
				/>
				<ValueRow
					label="Complete at last scan"
					value={number.format(data.complete)}
				/>
				<ValueRow label="Archived" value={number.format(data.archived)} />
				<ValueRow label="Subagents" value={number.format(data.subagents)} />
			</RowList>
			<RowHeading>Usage</RowHeading>
			<RowList>
				<ValueRow
					label="Total cost"
					value={usd.format(t.reported + t.estimated + data.undatedCost)}
				/>
				<ValueRow label="Reported cost" value={usd.format(t.reported)} />
				<ValueRow label="Estimated cost" value={usd.format(t.estimated)} />
				{data.undatedCost !== 0 && (
					<ValueRow label="Undated cost" value={usd.format(data.undatedCost)} />
				)}
				<Tokens usage={t} />
			</RowList>
			<Undated data={data} />
			<RowHeading>Agent activity</RowHeading>
			<RowList>
				<ValueRow label="Model calls" value={number.format(t.answers)} />
				<ValueRow label="Tool calls" value={number.format(t.tools)} />
				<ValueRow label="Tool errors" value={number.format(t.errors)} />
				<ValueRow
					label="Repeated tool failures"
					value={number.format(t.loops)}
				/>
				<ValueRow label="Compactions" value={number.format(t.compactions)} />
			</RowList>
			<RowHeading>Your replies</RowHeading>
			<RowList>
				<ValueRow label="Total" value={number.format(t.replies)} />
				<ReplyDetails counts={t} />
			</RowList>
		</>
	);
}

function Tokens({ usage }: { usage: Usage }) {
	return (
		<>
			<ValueRow label="Input tokens" value={number.format(usage.input)} />
			<ValueRow label="Output tokens" value={number.format(usage.output)} />
			<ValueRow label="Cache reads" value={number.format(usage.cacheRead)} />
			<ValueRow label="Cache writes" value={number.format(usage.cacheWrite)} />
		</>
	);
}

const rate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
function ReplyDetails({ counts }: { counts: Counts }) {
	return (
		<>
			<ValueRow
				label="Repeated messages"
				value={number.format(counts.repeat)}
			/>
			<ValueRow
				label="Please or thanks"
				value={number.format(counts.courtesy)}
			/>
			<ValueRow
				label="After a tool error"
				value={number.format(counts.afterError)}
			/>
			<ValueRow
				label="Frustration after errors"
				value={number.format(counts.rageAfterError)}
			/>
		</>
	);
}

function Rage({ counts }: { counts: Counts }) {
	const { rage, replies } = counts;
	return (
		<ValueRow
			label="Rage per 100 replies"
			description={
				number.format(rage) +
				" of " +
				number.format(replies) +
				(replies === 1 ? " reply" : " replies")
			}
			value={replies ? rate.format((100 * rage) / replies) : "No replies"}
		/>
	);
}

function Activity({ label, counts }: { label: string; counts: Counts }) {
	const [expanded, setExpanded] = useState(false);
	return (
		<>
			<ValueRow
				label={<span className={styles["name"]}>{label}</span>}
				description={
					number.format(counts.answers) +
					(counts.answers === 1 ? " model call · " : " model calls · ") +
					number.format(counts.tools) +
					(counts.tools === 1 ? " tool call" : " tool calls")
				}
				value={usd.format(counts.reported + counts.estimated)}
				onChoose={() => setExpanded(!expanded)}
			/>
			{expanded && (
				<>
					<ValueRow label="Reported cost" value={usd.format(counts.reported)} />
					<ValueRow
						label="Estimated cost"
						value={usd.format(counts.estimated)}
					/>
					<Tokens usage={counts} />
					<ValueRow label="Tool errors" value={number.format(counts.errors)} />
					<Rage counts={counts} />
					<ReplyDetails counts={counts} />
					<ValueRow
						label="Repeated tool failures"
						value={number.format(counts.loops)}
					/>
				</>
			)}
		</>
	);
}

function Breakdown({ data, section }: { data: Snapshot; section: string }) {
	if (section === "Tools")
		return (
			<>
				<RowHeading>Calls by tool</RowHeading>
				<RowList>
					{data.tools.length === 0 && <ValueRow label="No tool calls" />}
					{data.tools
						.toSorted((a, b) => b.calls - a.calls)
						.map((tool) => (
							<ValueRow
								key={tool.name}
								label={
									<span className={styles["name"]}>
										{tool.name || "Unknown tool"}
									</span>
								}
								description={
									number.format(tool.errors) +
									(tool.errors === 1 ? " error" : " errors")
								}
								value={number.format(tool.calls)}
							/>
						))}
				</RowList>
			</>
		);
	const days = section === "Days (UTC)";
	const rows = days
		? data.days
				.toReversed()
				.map((d) => <Activity key={d.day} label={d.day} counts={d} />)
		: data.models
				.toSorted(
					(a, b) => b.reported + b.estimated - (a.reported + a.estimated),
				)
				.map((m) => (
					<Activity
						key={JSON.stringify([m.provider, m.model])}
						label={[m.provider, m.model || "Unknown model"]
							.filter(Boolean)
							.join(" / ")}
						counts={m}
					/>
				));
	return (
		<>
			<RowHeading>{days ? "Cost by day" : "Cost by model"}</RowHeading>
			<RowList>
				{rows.length ? rows : <ValueRow label="No dated activity" />}
			</RowList>
			{days && <Undated data={data} />}
		</>
	);
}
function Undated({ data }: { data: Snapshot }) {
	const u = data.undated;
	if (
		!data.undatedCost &&
		!u.input &&
		!u.output &&
		!u.cacheRead &&
		!u.cacheWrite
	)
		return null;
	return (
		<>
			<RowHeading>Undated usage included in totals</RowHeading>
			<RowList>
				<ValueRow label="Cost" value={usd.format(data.undatedCost)} />
				<Tokens usage={u} />
			</RowList>
		</>
	);
}
