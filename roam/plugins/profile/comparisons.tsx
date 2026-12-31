import { useState, type ReactNode } from "react";
import {
	compact,
	integer,
	modelName,
	money,
	tokens,
	type Model,
	type Ranking,
} from "./figures.ts";
import type { Language, Snapshot } from "./profile.ts";
import s from "./comparisons.module.css";

function Panel({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className={s["column"]}>
			<header>
				<h2>{title}</h2>
			</header>
			<div className={s["card"]}>{children}</div>
		</section>
	);
}

function Bar({ value, max }: { value: number; max: number }) {
	return (
		<div className={s["track"]}>
			<div style={{ width: (100 * value) / Math.max(1, max) + "%" }} />
		</div>
	);
}

type Datum = { label: string; value: number; hint?: string };
function Bars({ rows }: { rows: Datum[] }) {
	const max = Math.max(...rows.map((r) => r.value));
	return (
		<div className={s["bars"]}>
			{rows.map(({ label, value, hint }) => (
				<div key={label} title={hint ?? label}>
					<div>
						<span>{label}</span>
						<span>{integer(value)}</span>
					</div>
					<Bar value={value} max={max} />
				</div>
			))}
		</div>
	);
}

function Mini({ label, value }: { label: string; value: number }) {
	return (
		<div>
			<small>{label}</small>
			<span>{integer(value)}</span>
		</div>
	);
}

function Models({ models, total }: { models: Model[]; total: number }) {
	return (
		<Panel title="Models">
			<div className={s["model"]}>
				<small>Model</small>
				<small>Sessions</small>
				<small>Tokens</small>
			</div>
			{models.slice(0, 6).map((m) => (
				<div key={JSON.stringify([m.provider, m.model])} className={s["model"]}>
					<div title={m.provider + " · " + m.model}>
						<span>{modelName(m.model)}</span>
						<Bar value={tokens(m)} max={total} />
					</div>
					<span>{integer(m.sessions)}</span>
					<span>{compact(tokens(m))}</span>
				</div>
			))}
		</Panel>
	);
}

function Cost({ data, models }: { data: Snapshot; models: Model[] }) {
	const [all, expand] = useState(false);
	const t = data.totals;
	const rows = models.toSorted(
		(a, b) => b.estimated + b.reported - a.estimated - a.reported,
	);
	const unattributed = data.undatedCost > 0 || tokens(data.undated) > 0;
	return (
		<section className={s["cost"]}>
			<header>
				<h2>Cost by model</h2>
				{rows.length > 6 && (
					<button type="button" onClick={() => expand(!all)}>
						{all ? "Top six" : "All " + rows.length + " models"}
					</button>
				)}
			</header>
			<div className={s["card"]}>
				<div className={s["bill"]}>
					<strong>
						{money(t.reported + t.estimated + data.undatedCost, true)}
					</strong>
					<span>lifetime</span>
					<span>
						{money(t.reported, true)} reported · {money(t.estimated, true)}{" "}
						estimated
					</span>
				</div>
				<div className={s["table"]}>
					<table aria-label="Costs by model">
						<thead>
							<tr>
								<th scope="col">Model</th>
								<th scope="col">Tokens</th>
								<th scope="col">Reported</th>
								<th scope="col">Estimated</th>
							</tr>
						</thead>
						<tbody>
							{(all ? rows : rows.slice(0, 6)).map((m) => (
								<tr key={JSON.stringify([m.provider, m.model])}>
									<th scope="row" title={m.model}>
										{modelName(m.model)} <span>{m.provider}</span>
									</th>
									<td>{compact(tokens(m))}</td>
									<td>{m.reported ? money(m.reported, true) : "—"}</td>
									<td>{m.estimated ? money(m.estimated, true) : "—"}</td>
								</tr>
							))}
							{unattributed && (
								<tr>
									<th scope="row">Undated</th>
									<td>{compact(tokens(data.undated))}</td>
									<td colSpan={2}>
										{money(data.undatedCost, true)} unclassified
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	);
}

export function Comparisons({
	data,
	ranked,
}: {
	data: Snapshot;
	ranked: Ranking;
}) {
	const t = data.totals;
	const split = [
		["Input", t.input],
		["Output", t.output],
		["Cache read", t.cacheRead],
		["Cache write", t.cacheWrite],
	] as const;
	return (
		<>
			<Cost data={data} models={ranked.models} />
			<div className={s["trio"]}>
				<Models models={ranked.models} total={tokens(t)} />
				<Panel title="Tokens">
					<div className={s["inset"]}>
						{split.map(([name, value]) => (
							<div className={s["split"]} key={name}>
								<span>{name}</span>
								<span title={integer(value)}>{compact(value)}</span>
							</div>
						))}
						<div className={s["foot"]}>
							<Mini label="Model calls" value={t.answers} />
							<Mini label="Prompts" value={t.prompts} />
						</div>
					</div>
				</Panel>
				<Panel title="Tools">
					<div className={s["inset"]} data-accent="gold">
						<Bars
							rows={ranked.tools.slice(0, 9).map((tool) => ({
								label: tool.name.replace(/_/g, " "),
								value: tool.calls,
								hint:
									tool.name +
									" · " +
									integer(tool.errors) +
									" errors in " +
									integer(tool.sessions) +
									" sessions",
							}))}
						/>
						<div className={s["foot"]}>
							<Mini label="Calls" value={t.tools} />
							<Mini label="Errors" value={t.errors} />
							<Mini label="Compactions" value={t.compactions} />
						</div>
					</div>
				</Panel>
			</div>
		</>
	);
}

function Signals({
	title,
	values,
	prompts,
}: {
	title: string;
	values: Language[keyof Language];
	prompts: number;
}) {
	const rows = Object.entries(values).map(([name, value]) => ({
		label:
			name.charAt(0).toUpperCase() + name.slice(1).replace(/([A-Z])/g, " $1"),
		value,
	}));
	const total = rows.reduce((sum, r) => sum + r.value, 0);
	return (
		<div className={s["signal"]} data-accent={title}>
			<header>
				<h3>{title}</h3>
				<strong>{integer(total)}</strong>
			</header>
			<Bars rows={rows} />
			<div className={s["rate"]}>
				{prompts
					? ((100 * total) / prompts).toFixed(1) + " per 100 prompts"
					: "No prompts"}
			</div>
		</div>
	);
}

export function LanguageCards({
	data,
	models,
}: {
	data: Snapshot;
	models: Model[];
}) {
	const [selected, pick] = useState("");
	const key = (m: Model) => JSON.stringify([m.provider, m.model]);
	const t = models.find((m) => key(m) === selected) ?? data.totals;
	return (
		<section className={s["language"]}>
			<header>
				<h2>
					Language <span>{integer(t.prompts)} prompts</span>
				</h2>
				<select
					aria-label="Language by model"
					value={selected}
					onChange={(event) => pick(event.target.value)}
				>
					<option value="">All models</option>
					{models.map((m) => (
						<option key={key(m)} value={key(m)}>
							{modelName(m.model)} · {m.provider}
						</option>
					))}
				</select>
				<div title={integer(t.rage) + " of " + integer(t.replies) + " replies"}>
					Rage per 100 replies{" "}
					<strong>
						{t.replies ? ((100 * t.rage) / t.replies).toFixed(2) : "—"}
					</strong>
				</div>
			</header>
			<div className={s["trio"]}>
				<Signals
					title="Courtesy"
					values={t.language.courtesy}
					prompts={t.prompts}
				/>
				<Signals
					title="Collaboration"
					values={t.language.collaboration}
					prompts={t.prompts}
				/>
				<Signals
					title="Friction"
					values={t.language.friction}
					prompts={t.prompts}
				/>
			</div>
			<div className={s["context"]}>
				<span>
					{integer(t.rage)} of {integer(t.replies)} replies flagged
				</span>
				<span>{integer(t.repeat)} repeated</span>
				<span>
					{integer(t.rageAfterError)} of {integer(t.afterError)} flagged after
					tool errors
				</span>
				<span>{integer(t.loops)} failed tool loops</span>
			</div>
		</section>
	);
}
