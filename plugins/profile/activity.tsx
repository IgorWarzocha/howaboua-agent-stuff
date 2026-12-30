import { useState } from "react";
import type { Snapshot } from "./profile.ts";
import styles from "./profile.module.css";

const dayMs = 86_400_000;
const weeks = 18;
const shortDate = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

function dayCount(value: number) {
	return value.toLocaleString() + (value === 1 ? " day" : " days");
}

// UTC days with model calls, in ascending order as supplied by the report.
function streaks(active: Map<number, number>, today: number) {
	let current = 0;
	let longest = 0;
	let last = -Infinity;
	for (const day of active.keys()) {
		if (day > today) break;
		current = day === last + 1 ? current + 1 : 1;
		longest = Math.max(longest, current);
		last = day;
	}
	return { current: last >= today - 1 ? current : 0, longest };
}

export function ActivityCalendar({ days }: { days: Snapshot["days"] }) {
	const [today] = useState(() => Math.floor(Date.now() / dayMs));
	const active = new Map<number, number>();
	for (const { day, answers } of days) {
		if (answers > 0) active.set(Date.parse(day) / dayMs, answers);
	}
	const { current, longest } = streaks(active, today);
	const monday = today - ((new Date(today * dayMs).getUTCDay() + 6) % 7);
	const first = monday - 7 * (weeks - 1);
	const dates = Array.from({ length: 7 * weeks }, (_, index) => first + index);
	return (
		<figure
			aria-label={
				dates.filter((day) => day <= today && active.has(day)).length +
				" days with model calls in the last " +
				weeks +
				" weeks"
			}
			className={styles["calendar"]}
		>
			<figcaption className={styles["caption"]}>
				<strong>Model calls · UTC</strong>
				<span>
					{shortDate.format(first * dayMs)} to {shortDate.format(today * dayMs)}
				</span>
			</figcaption>
			<div className={styles["plot"]}>
				<div aria-hidden className={styles["weekdays"]}>
					<span>Mon</span>
					<span>Thu</span>
					<span>Sun</span>
				</div>
				<div className={styles["weeks"]} aria-hidden>
					{dates.map((day) => {
						const calls = active.get(day) ?? 0;
						const title =
							new Date(day * dayMs).toISOString().slice(0, 10) +
							": " +
							calls.toLocaleString() +
							(calls === 1 ? " model call" : " model calls");
						return (
							<span
								key={day}
								className={styles["pixel"]}
								title={day > today ? undefined : title}
								data-level={
									day > today
										? "future"
										: calls >= 100
											? 3
											: calls >= 10
												? 2
												: calls > 0
													? 1
													: 0
								}
							/>
						);
					})}
				</div>
			</div>
			<div className={styles["legend"]}>
				{["0", "1–9", "10–99", "100+"].map((text, index) => (
					<span key={text}>
						<i className={styles["pixel"]} data-level={index} />
						{text}
					</span>
				))}
			</div>
			<div className={styles["streaks"]}>
				<div>
					Current streak<strong>{dayCount(current)}</strong>
				</div>
				<div>
					Best streak<strong>{dayCount(longest)}</strong>
				</div>
				<div>
					Active days<strong>{active.size.toLocaleString()}</strong>
				</div>
			</div>
		</figure>
	);
}
