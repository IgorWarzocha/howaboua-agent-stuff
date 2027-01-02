import { ButtonLink } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	inEffectOf,
	MenuBookIcon,
	SwitchRow,
	useAction,
	useLinks,
	useMessages,
	usePageView,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import {
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { ShowSkillsInSidebar, SkillsSettingsKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { skillsPlugin } from "../plugin.ts";
import styles from "./skills.module.css";

export function SkillsSidebarPreference(props: PreferenceControlProps) {
	const [checked, set] = usePreference(ShowSkillsInSidebar);
	const action = useAction();
	return (
		<>
			<SwitchRow
				{...props}
				checked={checked}
				disabled={action.pending}
				onChange={(next) => void action.run((ctx) => set(next, ctx))}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}

function SkillsRail({ root }: { readonly root: WorkspaceId }) {
	const [shown] = usePreference(ShowSkillsInSidebar);
	return shown ? <SkillsRailLink root={root} /> : null;
}

function SkillsRailLink({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const page = usePageView();
	const listed = useThings(root, { kind: SkillsSettingsKind });
	if (listed.kind !== "ready") return null;
	const row = inEffectOf(listed.rows, SkillsSettingsKind.name);
	if (!row) return null;
	const target = page.kind === "app" ? page.focus : null;
	const current = target?.kind === "thing" && target.thing === row.thing;
	return (
		<ButtonLink
			hierarchy="tertiary"
			aria-current={current ? "page" : undefined}
			href={links.href({
				kind: "thing",
				workspace: row.from ?? root,
				thing: row.thing,
			})}
			iconStart={<MenuBookIcon />}
		>
			<span className={styles["railLabel"]}>{t("kindTitle")}</span>
		</ButtonLink>
	);
}

/** After Search (2), Feed (3) and Routines (4). */
export const skillsSection: CodingRailSection = {
	slot: "header",
	part: skillsPlugin.id("rail"),
	order: 5,
	component: SkillsRail,
};
