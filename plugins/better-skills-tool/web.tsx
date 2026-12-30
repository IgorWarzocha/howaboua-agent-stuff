import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	MenuBookIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { CatalogNoticeEntry, SkillsSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { skillsPlugin } from "./plugin.ts";
import { SkillKind } from "./skills/kind.ts";
import { SkillsPage } from "./ui/page.tsx";
import { skillsSection } from "./ui/rail.tsx";
import { SkillsSettings } from "./ui/settings.tsx";
import { SkillMake } from "./ui/skill-form.tsx";
import { SKILL_READ } from "./ui/held-skill.ts";
import { SkillScreen } from "./ui/skill-view.tsx";
import styles from "./ui/skills.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(CodingRailSections, [skillsSection]);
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
		// A view would give every skill a row in the sidebar. They're listed on the Skills page.
		views: [],
		make: { component: SkillMake },
		settings: { component: SkillScreen, read: SKILL_READ },
	});
	thingMention(self, SkillKind, {
		title: messages.message("skill"),
		icon: MenuBookIcon,
	});
	// The page belongs to the settings, so there is one of it and its gear is there.
	thingPage(self, SkillsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: MenuBookIcon,
		configuration: true,
		settings: { component: SkillsSettings },
		views: [
			{
				id: skillsPlugin.view("overview"),
				title: messages.message("kindTitle"),
				area: "main",
				component: SkillsPage,
			},
		],
	});
});
