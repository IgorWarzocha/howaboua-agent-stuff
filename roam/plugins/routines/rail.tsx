// The rail's Routines row: a header control of the coding app's rail (`CodingRailSections`, `/v1/web/coding`), below
// Search (`pi.coding.search` has order 2, so order 3). It is a link to the plugin's page (`ROUTINES_PAGE`), so a
// plain click opens it in place, and a copied address, a reload or Back lands on it as any page.

import { ButtonLink } from "@earendil-works/elanor-react";
import {
	CalendarMonthIcon,
	homePath,
	useLinkHref,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { RoutinesApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { routinesPlugin } from "./plugin.ts";
import styles from "./rail.module.css";

/** The routines page's address, in the home form: the plugin's app, where no place opens it. */
const ROUTINES_PAGE = homePath([], RoutinesApp);

/** The rail's Routines row: a tertiary button with the plugin's calendar glyph, as Search and + New have theirs. */
function RoutinesRail() {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<ButtonLink
			data-routines-rail=""
			hierarchy="tertiary"
			href={href(ROUTINES_PAGE)}
			iconStart={<CalendarMonthIcon />}
		>
			<span className={styles["label"]}>{t("title")}</span>
		</ButtonLink>
	);
}

/** The rail's Routines row, below Search. */
export const routinesSection: CodingRailSection = {
	slot: "header",
	part: routinesPlugin.id("rail"),
	order: 3,
	component: RoutinesRail,
};
