// The routines page (`howaboua.routines.page`, the plugin's app, which the rail's Routines row opens): every routine
// of this Pi by group, as the side pane beside a chat lists them, each naming its chat. It holds the same
// `RoutinesPage`, so only the owners of the Pi see it; anyone else is told it isn't theirs. As the Plugins page, it
// names itself in its content.

import { Heading, Text } from "@earendil-works/elanor-react";
import {
	type AppProps,
	CalendarMonthIcon,
	ErrorLine,
	NotAvailable,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { RoutinesPage } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./page.module.css";
import { RoutineList } from "./pane/pane.tsx";
import type { Calls } from "./pane/routine-row.tsx";

const READ = ["routines"] as const;

/** The routines page: every routine of this Pi, by group. */
export function RoutinesAppView(_props: AppProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(RoutinesPage, {}, READ);
	return (
		<div className={styles["app"]} data-routines-page="">
			<div className={styles["page"]}>
				<div className={styles["head"]}>
					<span className={styles["glyph"]}>
						<CalendarMonthIcon />
					</span>
					<div className={styles["headText"]}>
						<Heading className={styles["title"]} level={2}>
							{t("title")}
						</Heading>
						<Text className={styles["note"]}>{t("pageNote")}</Text>
					</div>
				</div>
				{hold.kind === "failed" ? (
					<ErrorLine text={hold.error} />
				) : hold.kind === "loading" ? null : hold.kind !== "ready" ? (
					<NotAvailable />
				) : (
					<div className={styles["list"]}>
						<RoutineList
							calls={hold.held.plain as Calls}
							empty={t("emptyAnywhere")}
							routines={hold.held.data.routines}
						/>
					</div>
				)}
			</div>
		</div>
	);
}
