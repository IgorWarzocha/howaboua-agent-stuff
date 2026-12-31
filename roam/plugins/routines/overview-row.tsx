import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	BoltIcon,
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentProps, type ReactNode, useState } from "react";
import type { Routine } from "./contract.ts";
import { messages } from "./messages.ts";
import { RoutineDetails, preview } from "./routine-details.tsx";
import { isEventSchedule } from "./schedule.ts";
import {
	type Calls,
	type RoutineRow,
	time,
	useOutcome,
} from "./pane/routine-row.tsx";
import styles from "./page.module.css";

export function OverviewRow({
	routine,
	calls,
	chat,
}: ComponentProps<typeof RoutineRow>) {
	const { t } = useMessages(messages);
	const outcome = useOutcome();
	const action = useAction();
	const [open, setOpen] = useState(false);
	const { name, recent, schedule, paused, nextAt, quiet, why, state, feed } =
		routine;
	const last = recent[0];
	const suggested = state === "suggested";
	const failed = last?.ending === "failed";
	const result = suggested
		? why
		: !failed && quiet > 1
			? t("quietRuns", quiet)
			: last
				? outcome({ ...last, text: preview(last.text, t("output")) })
				: t("notRun");
	return (
		<article className={styles["row"]} data-routine-row="" aria-label={name}>
			<div className={styles["top"]}>
				<button
					type="button"
					className={styles["name"]}
					aria-expanded={open}
					onClick={() => setOpen(!open)}
				>
					{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
					<span>{name}</span>
				</button>
				{!suggested && (
					<Actions routine={routine} calls={calls} action={action} />
				)}
			</div>
			<div className={styles["meta"]}>
				{chat}
				{feed && <span>{t("feedBadge")}</span>}
				<span>{schedule}</span>
				{!suggested && !paused && nextAt > 0 && (
					<span>{t("next", time(nextAt))}</span>
				)}
			</div>
			<div className={styles["outcome"]} data-failed={failed || undefined}>
				{last && !suggested && (
					<time dateTime={new Date(last.at).toISOString()}>
						{time(last.at)}
					</time>
				)}
				{result}
			</div>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			{open && <RoutineDetails routine={routine} />}
		</article>
	);
}

function Actions({
	routine,
	calls,
	action,
}: {
	routine: Routine;
	calls: Calls;
	action: ReturnType<typeof useAction>;
}) {
	const { t } = useMessages(messages);
	const { name, session, paused, nextAt } = routine;
	function control(verb: "pause" | "resume" | "run", icon: ReactNode) {
		return (
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							hierarchy="tertiary"
							density="default"
							aria-label={t("action", t(verb), name)}
							disabled={action.pending}
							onClick={() =>
								void action.run((ctx) => calls[verb]({ session, name }, ctx))
							}
						>
							{icon}
						</IconButton>
					}
				/>
				<Tip label={t(verb)} />
			</Tooltip.Root>
		);
	}
	return (
		<div className={styles["actions"]}>
			{(paused || nextAt > 0 || isEventSchedule(routine.schedule)) &&
				control(
					paused ? "resume" : "pause",
					<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
						<path d={paused ? "M7 4v16l13-8z" : "M6 5h4v14H6zm8 0h4v14h-4z"} />
					</svg>,
				)}
			{control("run", <BoltIcon />)}
			<Tooltip.Root>
				<ConfirmPopover
					act={t("remove")}
					title={name}
					text={t("confirm")}
					onConfirm={async (ctx) => {
						await calls.remove({ session, name }, ctx);
					}}
					trigger={
						<Tooltip.Trigger
							render={
								<IconButton
									hierarchy="tertiary"
									density="default"
									aria-label={t("action", t("remove"), name)}
									disabled={action.pending}
								>
									<DeleteIcon />
								</IconButton>
							}
						/>
					}
				/>
				<Tip label={t("remove")} />
			</Tooltip.Root>
		</div>
	);
}

function Tip({ label }: { label: string }) {
	return (
		<Tooltip.Portal>
			<Tooltip.Positioner>
				<Tooltip.Popup>{label}</Tooltip.Popup>
			</Tooltip.Positioner>
		</Tooltip.Portal>
	);
}
