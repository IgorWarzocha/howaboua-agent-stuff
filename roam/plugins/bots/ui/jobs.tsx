import { Button, Stack } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	ErrorLine,
	NotAvailable,
	useHeld,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Bot, type Job, JobsPage } from "../contract.ts";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";
import styles from "./bots.module.css";

const READ = ["jobs", "bots", "free"] as const;
const GROUPS = [
	["waiting", "waiting"],
	["working", "stateWorking"],
	["sleeping", "stateSleeping"],
	["over", "over"],
] as const;
const groupOf = ({ state }: Job) =>
	state === "done" || state === "failed" ? "over" : state;

const time = (at: number) =>
	new Date(at).toLocaleString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
		...(new Date(at).toDateString() === new Date().toDateString()
			? {}
			: { weekday: "short", month: "short", day: "numeric" }),
	});

/** Everything the bots have taken on: this one's, or everybody's. */
export function JobsPane({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(JobsPage, {}, READ);
	const [picked, setPicked] = useState<boolean>();
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready") return <NotAvailable />;
	const { jobs, bots, free } = hold.held.data;
	const isBot = bots.some((bot) => bot.session === session);
	const everyone = picked ?? !isBot;
	const here = jobs.filter(
		(job) => job.bot === session || job.from === session,
	);
	const shown = everyone ? jobs : here;
	const groups = Map.groupBy(
		shown.toSorted((a, b) => b.at - a.at),
		groupOf,
	);
	return (
		<div className={styles["pane"]}>
			<Stack direction="row" gap="small">
				{([false, true] as const).map((all) => (
					<Button
						aria-pressed={everyone === all}
						hierarchy={everyone === all ? "secondary" : "tertiary"}
						key={String(all)}
						onClick={() => setPicked(all)}
					>
						{t(all ? "everyBot" : "thisBot")}
					</Button>
				))}
			</Stack>
			{shown.length ? null : <p>{t("noJobs")}</p>}
			{GROUPS.map(([group, title]) => {
				const items = groups.get(group);
				return items ? (
					<section key={group}>
						<h3 className={styles["group"]}>{t(title)}</h3>
						{items.map((job) => (
							<JobRow
								bot={bots.find((bot) => bot.session === job.bot)}
								job={job}
								key={job.id}
								paused={
									job.own && job.state === "working" && !free.includes(job.bot)
								}
								cancel={(ctx) => hold.held.plain.cancel({ id: job.id }, ctx)}
							/>
						))}
					</section>
				) : null;
			})}
		</div>
	);
}

type Cancel = Parameters<typeof ConfirmPopover>[0]["onConfirm"];

function JobRow({
	job,
	bot,
	paused,
	cancel,
}: {
	job: Job;
	bot: Bot | undefined;
	/** Its own idea, while people use the project. */
	paused: boolean;
	cancel: (ctx: Parameters<Cancel>[0]) => Promise<unknown>;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { title, state, says, note, until, at, request } = job;
	const target = { kind: "workspace", workspace: placeOf(job.bot) } as const;
	const over = groupOf(job) === "over";
	return (
		<details className={styles["job"]} name="job" open={state === "waiting"}>
			<summary>
				<span className={styles["title"]}>
					{state === "failed" ? `${t("couldNot")}: ${title}` : title}
				</span>
				{says ? <span className={styles["says"]}>{says}</span> : null}
				<span className={styles["when"]}>
					<a
						href={links.href(target)}
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey) return;
							event.preventDefault();
							links.open(target);
						}}
					>
						{bot?.name || t("aBot")}
					</a>
					{` · ${paused ? t("onceLeft") : until ? t("wakes", time(until)) : time(at)}`}
				</span>
			</summary>
			<Stack gap="small">
				{state === "waiting" && request ? (
					<p className={styles["when"]}>{t("answerInInbox")}</p>
				) : null}
				{note ? (
					<>
						<h4>{t("whereItStands")}</h4>
						<p className={styles["note"]}>{note}</p>
					</>
				) : null}
				{over ? null : (
					<div>
						<ConfirmPopover
							act={t("cancel")}
							onConfirm={async (ctx) => {
								await cancel(ctx);
							}}
							text={t("cancelNote")}
							title={t("cancel")}
							trigger={
								<Button hierarchy="secondary" semantic="negative">
									{t("cancel")}
								</Button>
							}
						/>
					</div>
				)}
			</Stack>
		</details>
	);
}
