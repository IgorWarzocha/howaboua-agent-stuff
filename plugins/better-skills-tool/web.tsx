import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	MenuBookIcon,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { DocumentSettings, documentMessages } from "./ui/documents.tsx";
import {
	SourceSettings,
	sourceMessages,
	useNativeSkills,
} from "./ui/sources.tsx";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { SkillPreferences } from "./ui/preferences.tsx";
import { formMessages } from "./ui/documents-create.tsx";
import { CatalogNoticeEntry, SkillsSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./skills-settings.module.css";

export default defineFacet((_host, self) => {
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
	thingPage(self, SkillsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: MenuBookIcon,
		views: [],
		configuration: true,
		settings: { component: SkillsSettings },
	});
	preferenceSection(self, {
		name: "better-skills",
		title: messages.message("kindTitle"),
		icon: MenuBookIcon,
		component: SkillPreferences,
	});
	self.contribute(Translations, [
		...messages.translations,
		...documentMessages.translations,
		...sourceMessages.translations,
		...formMessages.translations,
	]);
});

function SkillsSettings(props: ThingSettingsProps<typeof SkillsSettingsKind>) {
	const { t } = useMessages(messages);
	const { held, readOnly } = props;
	const configure = held.can.configure;
	const enabled = useWatch(configure?.enabled);
	const action = useAction(held);
	if (!configure || enabled === undefined) return null;
	if (!enabled)
		return (
			<Stack align="stretch" className={styles["root"]} gap="small">
				<RowNote>{t("disabled")}</RowNote>
				{!readOnly && !props.kept && (
					<Button
						disabled={action.pending}
						onClick={() =>
							void action.run((ctx) =>
								configure.setEnabled({ enabled: true }, ctx),
							)
						}
					>
						{t("enable")}
					</Button>
				)}
				{action.error !== undefined && <ErrorLine text={action.error} />}
			</Stack>
		);
	return <EnabledSettings {...props} />;
}

function EnabledSettings(props: ThingSettingsProps<typeof SkillsSettingsKind>) {
	const { workspace } = props;
	const native = useNativeSkills({ workspace });
	return (
		<Stack align="stretch" className={styles["root"]} gap="medium">
			<DocumentSettings key={workspace} workspace={workspace} native={native} />
			<SourceSettings {...props} native={native} />
		</Stack>
	);
}
