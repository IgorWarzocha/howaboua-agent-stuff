import { Button, Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import type { Routine, Run } from "../contract.ts";
import { messages } from "../messages.ts";
import { isEventSchedule } from "../schedule.ts";
import styles from "./pane.module.css";

type Call = (
	args: Pick<Routine, "session" | "name">,
	ctx: Context,
) => Promise<null>;
export type Calls = Record<"pause" | "resume" | "run" | "remove", Call>;

const today = () => new Date().toDateString();
export const time = (at: number) =>
	new Date(at).toLocaleString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
		...(new Date(at).toDateString() === today()
			? {}
			: { weekday: "short", month: "short", day: "numeric" }),
	});

export function useOutcome() {
	const { t } = useMessages(messages);
	return ({ ending, text }: Run) =>
		ending === "quiet"
			? text || t("quiet")
			: ending === "post"
				? text
				: `${t(ending === "wake" ? "woke" : "failed")}: ${text}`;
}

export function RoutineRow({
	routine,
	calls,
	chat,
}: {
	routine: Routine;
	calls: Calls;
	/** Which chat it is in, when that isn't obvious. */
	chat?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const outcome = useOutcome();
	const action = useAction();
	const { memory, name, nextAt, paused, quiet, recent, script, session } =
		routine;
	const { prompt, state, why } = routine;
	const suggested = state === "suggested";
	const [last] = recent;
	const call = (verb: keyof Calls) =>
		void action.run((ctx) => calls[verb]({ session, name }, ctx));
	return (
		<details className={styles["routine"]} name="routine">
			<summary>
				<span className={styles["nameRow"]}>
					<span className={styles["name"]}>{name}</span>
					{routine.feed ? (
						<span className={styles["badge"]}>{t("feedBadge")}</span>
					) : null}
				</span>
				<span className={styles["last"]}>
					{suggested
						? why
						: quiet > 1
							? t("quietRuns", quiet)
							: last && outcome(last)}
				</span>
				<span className={styles["when"]}>
					{chat && <>{chat} · </>}
					{routine.schedule}
					{last && ` · ${t("last", time(last.at))}`}
					{!paused && nextAt > 0 && ` · ${t("next", time(nextAt))}`}
				</span>
			</summary>
			<Stack gap="small">
				<Stack direction="row" gap="small" wrap="wrap">
					{!suggested &&
						(nextAt > 0 || paused || isEventSchedule(routine.schedule)) && (
							<Button
								hierarchy="secondary"
								onClick={() => call(paused ? "resume" : "pause")}
								pending={action.pending}
							>
								{t(paused ? "resume" : "pause")}
							</Button>
						)}
					{!suggested && (
						<Button
							hierarchy="secondary"
							onClick={() => call("run")}
							pending={action.pending}
						>
							{t("run")}
						</Button>
					)}
					{!suggested && (
						<ConfirmPopover
							act={t("remove")}
							onConfirm={async (ctx) => {
								await calls.remove({ session, name }, ctx);
							}}
							text={t("confirm")}
							title={t("remove")}
							trigger={
								<Button hierarchy="secondary" semantic="negative">
									{t("remove")}
								</Button>
							}
						/>
					)}
				</Stack>
				{action.error !== undefined && <ErrorLine text={action.error} />}
				{prompt && (
					<>
						<h4>{t(script ? "tellsAfter" : "tells")}</h4>
						<p className={styles["prompt"]}>{prompt}</p>
					</>
				)}
				{recent.length > 0 && <h4>{t("runs")}</h4>}
				<ol className={styles["runs"]}>
					{recent.map((run) => (
						<li key={run.at}>
							<time dateTime={new Date(run.at).toISOString()}>
								{time(run.at)}
								{run.cost
									? ` · ${t("cost", run.cost.toFixed(run.cost < 0.01 ? 4 : 2))}`
									: ""}
							</time>
							<span>{outcome(run)}</span>
						</li>
					))}
				</ol>
				{script && (
					<>
						<h4>{t("script")}</h4>
						<pre>{script}</pre>
					</>
				)}
				{memory !== "{}" && (
					<>
						<h4>{t("memory")}</h4>
						<pre>{memory}</pre>
					</>
				)}
			</Stack>
		</details>
	);
}
