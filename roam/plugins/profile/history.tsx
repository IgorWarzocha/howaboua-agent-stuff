import { useState } from "react";
import {
	compact,
	duration,
	integer,
	modelName,
	relative,
	type Ranking,
} from "./figures.ts";
import type { Snapshot } from "./profile.ts";
import s from "./history.module.css";

function Model({ model, count }: { model: string; count: number }) {
	return (
		<span title={model}>
			{modelName(model)}
			{count > 1 && <small> +{count - 1}</small>}
		</span>
	);
}

export function ProjectTable({
	projects,
	onPick,
}: {
	projects: Ranking["projects"];
	onPick: (id: string) => void;
}) {
	const [all, expand] = useState(false);
	if (!projects.length) return null;
	return (
		<section className={s["history"]}>
			<header>
				<h2>Projects</h2>
				{projects.length > 12 && (
					<button type="button" onClick={() => expand(!all)}>
						{all
							? "Top twelve"
							: "All " + integer(projects.length) + " projects"}
					</button>
				)}
			</header>
			<div className={s["scroll"]}>
				<table aria-label="Projects">
					<thead>
						<tr>
							{[
								"Project",
								"Sessions",
								"Tokens",
								"Tools",
								"Top model",
								"Active",
							].map((h) => (
								<th key={h} scope="col">
									{h}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{(all ? projects : projects.slice(0, 12)).map((p) => (
							<tr key={p.id}>
								<th scope="row">
									<button
										type="button"
										onClick={() => onPick(p.id)}
										title={p.name}
									>
										{p.name}
									</button>
								</th>
								<td>{integer(p.sessions)}</td>
								<td>
									<strong>{compact(p.tokens)}</strong>
								</td>
								<td>{compact(p.tools)}</td>
								<td>
									<Model model={p.topModel} count={p.modelCount} />
								</td>
								<td>{relative(p.last)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

export function RecentSessions({ sessions }: { sessions: Snapshot["recent"] }) {
	if (!sessions.length) return null;
	return (
		<section className={s["history"]}>
			<header>
				<h2>Recent sessions</h2>
			</header>
			<div className={s["scroll"]}>
				<table aria-label="Recent sessions" className={s["recent"]}>
					<thead>
						<tr>
							{[
								"Session project",
								"Latest model",
								"Updated",
								"Msgs",
								"Tools",
								"Tokens",
								"Duration",
							].map((h) => (
								<th key={h} scope="col">
									{h}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{sessions.map((row, index) => (
							<tr key={index}>
								<th scope="row" title={row.project}>
									{row.project}
								</th>
								<td>
									<Model model={row.model} count={row.modelCount} />
								</td>
								<td>{relative(row.updated)}</td>
								<td>{integer(row.messages)}</td>
								<td>{integer(row.tools)}</td>
								<td>{compact(row.tokens)}</td>
								<td>{duration(row.durationMs)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}
