import { Heading } from "@earendil-works/elanor-react";
import {
	CalendarMonthIcon,
	ErrorLine,
	NotAvailable,
	type ThingViewProps,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type RoutinesKind, RoutinesPage } from "./contract.ts";
import { messages } from "./messages.ts";
import { OverviewRow } from "./overview-row.tsx";
import styles from "./page.module.css";
import { RoutineList } from "./pane/pane.tsx";
import type { Calls } from "./pane/routine-row.tsx";
import { RoutinesSettings } from "./settings.tsx";

const READ = ["routines"] as const;

export function RoutinesPageView(props: ThingViewProps<typeof RoutinesKind>) {
	const me = useMe();
	if (!me) return null;
	// The configuration's own row is visible to its readers, even without the owner shortcut.
	return me.kind === "person" && me.owner ? (
		<OwnerRoutines />
	) : (
		<RoutinesSettings held={props.held} readOnly />
	);
}

function OwnerRoutines() {
	const { t } = useMessages(messages);
	const hold = useHeld(RoutinesPage, {}, READ);
	return (
		<section
			aria-label={t("title")}
			className={styles["page"]}
			data-routines-page=""
		>
			<div className={styles["head"]}>
				<span className={styles["glyph"]}>
					<CalendarMonthIcon />
				</span>
				<Heading className={styles["title"]} level={2}>
					{t("title")}
				</Heading>
			</div>
			{hold.kind === "failed" ? (
				<ErrorLine text={hold.error} />
			) : hold.kind === "loading" ? null : hold.kind !== "ready" ? (
				<NotAvailable />
			) : (
				<div className={styles["list"]}>
					<RoutineList
						row={OverviewRow}
						calls={hold.held.plain as Calls}
						empty={t("emptyAnywhere")}
						routines={hold.held.data.routines}
					/>
				</div>
			)}
		</section>
	);
}
