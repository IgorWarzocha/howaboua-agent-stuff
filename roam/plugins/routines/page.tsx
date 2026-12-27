// The routines page (`howaboua.routines.page`, a modal route): the rail's Routines row opens it, and it draws in the
// coding app's content area beside the rail, which stays in use. Pi Roam 1.12 has no extension point for a plugin's
// screen inside the coding app (`docs/roam-issues/coding-content-page.md`), so the page portals into the app's content
// element (`[data-coding-app] > main`) over the screen under it while it shows. The address carries the page
// (`?modal=howaboua.routines.page`): Back, Escape and a reload keep their place, and a link out of it (a rail row)
// closes it. Every routine of this Pi by group, as the side pane beside a chat lists them, each naming its chat. It
// holds the same `RoutinesPage`, so only the owners of the Pi see it; anyone else is told it isn't theirs.

import { Heading, Text } from "@earendil-works/elanor-react";
import {
	CalendarMonthIcon,
	createPortal,
	ErrorLine,
	NotAvailable,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ModalRouteProps } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useState } from "react";
import { RoutinesPage } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./page.module.css";
import { RoutineList } from "./pane/pane.tsx";
import type { Calls } from "./pane/routine-row.tsx";

const READ = ["routines"] as const;

/** The coding app's content area: the main element beside its rail (coding's `app-frame.tsx`). */
const CONTENT_AREA = "[data-coding-app] > main";

/** The element the page draws in: the content area, else the page's own frame on the body (no coding app below it). */
function usePageHost(): HTMLElement {
	const [area, setArea] = useState<HTMLElement | null>(() =>
		document.querySelector<HTMLElement>(CONTENT_AREA),
	);
	useEffect(() => {
		// The page under the modal route may still be loading: its content area is looked for again as the document changes.
		const look = () => {
			const found = document.querySelector<HTMLElement>(CONTENT_AREA);
			setArea((kept) => (kept === found ? kept : found));
		};
		const watcher = new MutationObserver(look);
		watcher.observe(document.documentElement, {
			childList: true,
			subtree: true,
		});
		return () => watcher.disconnect();
	}, []);
	return area ?? document.body;
}

/** The routines page: every routine of this Pi, by group. */
export function RoutinesPageView({ close }: ModalRouteProps) {
	const host = usePageHost();
	const overApp = host !== document.body;
	useEscape(close);
	useCoverContentArea(overApp);
	const { t } = useMessages(messages);
	const hold = useHeld(RoutinesPage, {}, READ);
	return createPortal(
		<section
			aria-label={t("title")}
			className={
				overApp ? styles["sheet"] : `${styles["sheet"]} ${styles["fixed"]}`
			}
			data-routines-page=""
		>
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
		</section>,
		host,
	);
}

/**
 * The page covers the coding app's content area: that area is the page's containing block (`position: relative`) while
 * the page shows, and the screen under it is inert (no focus or screen reader reaches behind the page). Both are put
 * back as they were when the page goes.
 */
function useCoverContentArea(covered: boolean) {
	useEffect(() => {
		if (!covered) return;
		const area = document.querySelector<HTMLElement>(CONTENT_AREA);
		if (area === null) return;
		const position = area.style.position;
		area.style.position = "relative";
		const under = [...area.children].filter(
			(child): child is HTMLElement =>
				child instanceof HTMLElement &&
				!child.hasAttribute("data-routines-page"),
		);
		const was = under.map((child) => child.inert);
		for (const child of under) child.inert = true;
		return () => {
			area.style.position = position;
			under.forEach((child, at) => {
				child.inert = was[at] ?? false;
			});
		};
	}, [covered]);
}

/** Escape closes the page, unless what had the key took it (a popover's own dismissal closes first). */
function useEscape(close: () => void) {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			close();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [close]);
}
