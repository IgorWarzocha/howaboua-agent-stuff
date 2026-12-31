import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Routine, Run } from "./contract.ts";
import { messages } from "./messages.ts";
import { time, useOutcome } from "./pane/routine-row.tsx";
import styles from "./page.module.css";

// Keep logs and JSON in the run disclosure, not in the list.
export function preview(text: string, fallback: string) {
	const first = text.trim().split("\n", 1)[0]?.trim();
	if (!first) return "";
	if (first.startsWith("{") || first.startsWith("[")) return fallback;
	return first.length > 180 ? first.slice(0, 179) + "…" : first;
}

type Tab = "runs" | "prompt" | "script" | "memory";

export function RoutineDetails({ routine }: { routine: Routine }) {
	const { t } = useMessages(messages);
	const { recent, prompt, script, memory } = routine;
	const tabs: Tab[] = ["runs"];
	if (prompt) tabs.push("prompt");
	if (script) tabs.push("script");
	if (memory !== "{}") tabs.push("memory");
	const [selected, select] = useState<Tab>("runs");
	const tab = tabs.includes(selected) ? selected : "runs";
	return (
		<div className={styles["details"]}>
			<div className={styles["tabs"]}>
				{tabs.map((key) => (
					<Button
						key={key}
						hierarchy={key === tab ? "secondary" : "tertiary"}
						aria-pressed={key === tab}
						onClick={() => select(key)}
					>
						{t(key === "memory" ? "memoryTab" : key)}
						{key === "runs" && recent.length > 0
							? " (" + recent.length + ")"
							: ""}
					</Button>
				))}
			</div>
			<div className={styles["inspect"]} key={tab}>
				{tab === "runs" ? (
					recent.length ? (
						recent.map((run) => <RunLine key={run.at} run={run} />)
					) : (
						t("notRun")
					)
				) : (
					<pre>{routine[tab]}</pre>
				)}
			</div>
		</div>
	);
}

function RunLine({ run }: { run: Run }) {
	const { t } = useMessages(messages);
	const outcome = useOutcome();
	const { at, cost, ending, text } = run;
	return (
		<details className={styles["run"]}>
			<summary data-failed={ending === "failed" || undefined}>
				<time dateTime={new Date(at).toISOString()}>{time(at)}</time>
				<span>{outcome({ ...run, text: preview(text, t("output")) })}</span>
				{cost ? t("cost", cost.toFixed(cost < 0.01 ? 4 : 2)) : null}
			</summary>
			<pre>{outcome(run)}</pre>
		</details>
	);
}
