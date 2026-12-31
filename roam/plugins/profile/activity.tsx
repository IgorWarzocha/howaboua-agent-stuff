import { useMemo, useState } from "react";
import { compact, date, dayMs, duration, integer, tokens } from "./figures.ts";
import type { Snapshot } from "./profile.ts";
import s from "./activity.module.css";

function quantity(value: number, unit: string, plural = unit + "s") {
	return integer(value) + " " + (value === 1 ? unit : plural);
}

const metrics = ["Tokens", "Sessions", "Rage"] as const;
type Metric = (typeof metrics)[number];
function calendar(days: Snapshot["days"], metric: Metric) {
	const end = Math.floor(Date.now() / dayMs);
	const start = end - 364 - new Date(end * dayMs).getUTCDay();
	const values = new Map(
		days.map((d) => [
			Date.parse(d.day) / dayMs,
			metric === "Tokens"
				? tokens(d)
				: metric === "Sessions"
					? d.sessions
					: d.rage,
		]),
	);
	const series = Array.from(
		{ length: end - start + 1 },
		(_, index) => values.get(start + index) ?? 0,
	);
	const peak = Math.max(...series, 1);
	return { start, end, series, peak };
}

function Heatmap({ data, metric }: { data: Snapshot; metric: Metric }) {
	const { start, end, series, peak } = useMemo(
		() => calendar(data.days, metric),
		[data.days, metric],
	);
	const [selected, show] = useState<number>();
	const label = (index: number) => {
		const value = series[index] ?? 0;
		const amount =
			metric === "Rage"
				? quantity(value, "rage reply", "rage replies")
				: quantity(value, metric === "Tokens" ? "token" : "session");
		return date((start + index) * dayMs) + " · " + amount;
	};
	return (
		<div className={s["heat"]} data-metric={metric}>
			<figure
				className={s["grid"]}
				aria-label={metric + " per day over the past year, UTC"}
				onPointerLeave={() => show(undefined)}
				onPointerMove={(event) => {
					const index = (event.target as HTMLElement).dataset["index"];
					if (index !== undefined) show(Number(index));
				}}
			>
				{series.map((value, index) => (
					<span
						key={index}
						data-index={index}
						title={label(index)}
						style={
							value
								? {
										opacity:
											0.18 + 0.82 * Math.max(0.2, Math.sqrt(value / peak)),
										background: "var(--heat)",
									}
								: undefined
						}
					/>
				))}
			</figure>
			<div className={s["legend"]}>
				<span>{date(start * dayMs)}</span>
				<span>
					{selected !== undefined
						? label(selected)
						: metric === "Tokens"
							? "Token intensity"
							: metric === "Sessions"
								? "Active sessions"
								: "Rage replies"}
				</span>
				<span>{date(end * dayMs)}</span>
			</div>
		</div>
	);
}

function Stat({
	label,
	value,
	note,
}: {
	label: string;
	value: string;
	note: string;
}) {
	return (
		<div>
			<span>{label}</span>
			<strong>{value}</strong>
			<small title={note}>{note}</small>
		</div>
	);
}

export function Activity({ data }: { data: Snapshot }) {
	const [metric, setMetric] = useState<Metric>("Tokens");
	const peak = data.days.reduce<Snapshot["days"][number] | undefined>(
		(best, d) => (!best || tokens(d) > tokens(best) ? d : best),
		undefined,
	);
	const t = data.totals;
	return (
		<section className={s["activity"]}>
			<header>
				<h2>Activity</h2>
				<fieldset aria-label="Activity metric">
					{metrics.map((m) => (
						<button
							key={m}
							type="button"
							aria-pressed={m === metric}
							onClick={() => setMetric(m)}
						>
							{m}
						</button>
					))}
				</fieldset>
			</header>
			<div className={s["plot"]}>
				<Heatmap data={data} metric={metric} />
				<div className={s["statistics"]}>
					<Stat
						label="Sessions"
						value={integer(data.sessions)}
						note={quantity(data.days.length, "active day")}
					/>
					<Stat
						label="Active time"
						value={duration(t.activeMs)}
						note="estimated"
					/>
					<Stat
						label="Messages"
						value={integer(t.messages)}
						note={quantity(t.prompts, "prompt")}
					/>
					<Stat
						label="Tool calls"
						value={integer(t.tools)}
						note={quantity(t.errors, "error")}
					/>
					<Stat
						label="Peak day"
						value={peak ? compact(tokens(peak)) : "—"}
						note={peak ? date(Date.parse(peak.day)) : ""}
					/>
					<Stat
						label="Longest session"
						value={duration(data.longest.durationMs)}
						note={data.longest.project}
					/>
				</div>
			</div>
		</section>
	);
}
