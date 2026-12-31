import { ButtonLink } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	inEffectOf,
	useLinks,
	useMe,
	useMessages,
	usePageView,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { RoutinesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { routinesPlugin } from "./plugin.ts";
import styles from "./rail.module.css";

function RoutinesRail({ root }: { readonly root: WorkspaceId }) {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <OwnerLink root={root} /> : null;
}

function OwnerLink({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const page = usePageView();
	const listed = useThings(root, { kind: RoutinesKind });
	if (listed.kind !== "ready") return null;
	const row = inEffectOf(listed.rows, RoutinesKind.name);
	if (!row) return null;
	const target = page.kind === "app" ? page.focus : null;
	const current = target?.kind === "thing" && target.thing === row.thing;
	return (
		<ButtonLink
			data-routines-rail=""
			hierarchy="tertiary"
			aria-current={current ? "page" : undefined}
			href={links.href({
				kind: "thing",
				workspace: row.from ?? root,
				thing: row.thing,
			})}
			iconStart={<CalendarMonthIcon />}
		>
			<span className={styles["label"]}>{t("title")}</span>
		</ButtonLink>
	);
}

/** The rail's Routines row, after Search (2) and Feed (3). */
export const routinesSection: CodingRailSection = {
	slot: "header",
	part: routinesPlugin.id("rail"),
	order: 4,
	component: RoutinesRail,
};
