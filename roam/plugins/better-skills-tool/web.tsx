import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	MenuBookIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	CatalogNoticeEntry,
	ShowSkillsInSidebar,
	SkillsSettingsKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { SkillKind } from "./skills/kind.ts";
import { SkillsSidebarPreference, skillsSection } from "./ui/rail.tsx";
import { SkillsSettings } from "./ui/settings.tsx";
import { SkillMake } from "./ui/skill-form.tsx";
import { SKILL_READ } from "./ui/held-skill.ts";
import { SkillScreen } from "./ui/skill-view.tsx";
import styles from "./ui/skills.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(CodingRailSections, [skillsSection]);
	preferenceView(self, {
		group: messages.message("kindTitle"),
		preference: ShowSkillsInSidebar,
		title: messages.message("showInSidebar"),
		description: messages.message("showInSidebarNote"),
		component: SkillsSidebarPreference,
	});
	entryRenderer(self, CatalogNoticeEntry, function CatalogNotice({ entry }) {
		const { t } = useMessages(messages);
		const { added } = entry.data;
		if (added.length === 1)
			return (
				<span className={styles["notice"]}>{t("newSkill", added[0]!)}</span>
			);
		return (
			<details className={styles["notice"]}>
				<summary>{t("newSkills", added.length)}</summary>
				{added.join(", ")}
			</details>
		);
	});
	thingPage(self, SkillKind, {
		title: messages.message("skill"),
		icon: MenuBookIcon,
		// A view would give every skill a row in the sidebar. The settings list them.
		views: [],
		make: { component: SkillMake },
		settings: { component: SkillScreen, read: SKILL_READ },
	});
	thingMention(self, SkillKind, {
		title: messages.message("skill"),
		icon: MenuBookIcon,
	});
	// Settings and the list are one screen. A view would add a second row to the sidebar.
	thingPage(self, SkillsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: MenuBookIcon,
		configuration: true,
		settings: { component: SkillsSettings },
		views: [],
	});
});
