// Web facet of howaboua.skills: Settings screen (no skill CRUD manager) and translations.

import {
	Button,
	CodeSnippet,
	CopyButton,
	Field,
	Heading,
	Input,
	Stack,
	Text,
} from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	MenuBookIcon,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { CatalogNoticeEntry, SkillsSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	FLAT_LAYOUT_EXAMPLE,
	HIERARCHICAL_LAYOUT_EXAMPLE,
	MIGRATE_SKILLS_PROMPT,
} from "./settings-prompt.ts";
import styles from "./skills-settings.module.css";

function useDraft(saved: string) {
	const [draft, setDraft] = useState({ saved, value: saved });
	if (draft.saved !== saved) setDraft({ saved, value: saved });
	return [draft.value, (value: string) => setDraft({ saved, value })] as const;
}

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
	self.contribute(Translations, messages.translations);
});

function SkillsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof SkillsSettingsKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const globalRoot = useWatch(readable?.globalRoot);
	const repoSkillsPath = useWatch(readable?.sessionRoot);
	const includeProjectSkills = useWatch(readable?.includeProjectSkills);
	const excludeUserAgentsSkills = useWatch(readable?.excludeUserAgentsSkills);
	const action = useAction(held);

	const [globalDraft, setGlobalDraft] = useDraft(
		globalRoot === undefined ? "" : globalRoot,
	);
	const [repoSkillsDraft, setRepoSkillsDraft] = useDraft(repoSkillsPath ?? "");
	const canRenderSettings =
		readable !== undefined &&
		enabled !== undefined &&
		includeProjectSkills !== undefined &&
		excludeUserAgentsSkills !== undefined &&
		globalRoot !== undefined &&
		repoSkillsPath !== undefined;

	return (
		<Stack className={styles["root"]} gap="medium">
			{canRenderSettings ? (
				<Stack gap="small">
					<RowHeading>{t("settingsDiscoveryHeading")}</RowHeading>
					<RowList>
						<SwitchRow
							checked={enabled}
							description={t("enabledLine")}
							label={t("enabled")}
							onChange={
								configure
									? (next) =>
											void action.run((ctx) =>
												configure.setEnabled({ enabled: next }, ctx),
											)
									: undefined
							}
						/>
						<SwitchRow
							checked={includeProjectSkills}
							description={t("includeProjectSkillsLine")}
							label={t("includeProjectSkills")}
							onChange={
								configure
									? (next) =>
											void action.run((ctx) =>
												configure.setIncludeProjectSkills(
													{ enabled: next },
													ctx,
												),
											)
									: undefined
							}
						/>
						<SwitchRow
							checked={excludeUserAgentsSkills}
							description={t("excludeUserAgentsSkillsLine")}
							label={t("excludeUserAgentsSkills")}
							onChange={
								configure
									? (next) =>
											void action.run((ctx) =>
												configure.setExcludeUserAgentsSkills(
													{ excluded: next },
													ctx,
												),
											)
									: undefined
							}
						/>
					</RowList>
					<RowNote>{t("nativeCatalogNote")}</RowNote>

					<RowHeading>{t("settingsPathsHeading")}</RowHeading>
					<Stack className={styles["card"]} gap="small">
						<Field.Root className={styles["field"]}>
							<Field.Label>{t("globalRoot")}</Field.Label>
							<Input
								disabled={!configure}
								onValueChange={(value) => setGlobalDraft(value)}
								placeholder="~/.config/pi/skills"
								type="text"
								value={globalDraft}
							/>
							<Field.Description>{t("globalRootHint")}</Field.Description>
						</Field.Root>
						<Field.Root className={styles["field"]}>
							<Field.Label>{t("sessionRoot")}</Field.Label>
							<Input
								disabled={!configure}
								onValueChange={(value) => setRepoSkillsDraft(value)}
								placeholder=".pi/skills"
								type="text"
								value={repoSkillsDraft}
							/>
							<Field.Description>{t("sessionRootHint")}</Field.Description>
						</Field.Root>
						{configure ? (
							<div className={styles["actions"]}>
								<Button
									density="compact"
									disabled={action.pending}
									onClick={() =>
										void action.run((ctx) =>
											configure.setPaths(
												{
													globalRoot: globalDraft,
													sessionRoot: repoSkillsDraft,
												},
												ctx,
											),
										)
									}
								>
									{t("savePaths")}
								</Button>
							</div>
						) : null}
					</Stack>

					<ErrorLine text={action.error} />
				</Stack>
			) : null}

			<details>
				<summary>{t("overviewHeading")}</summary>
				<Stack gap="small">
					<Text className={styles["note"]}>{t("overviewBody")}</Text>
					<ul className={styles["list"]}>
						<li>{t("overviewPointCache")}</li>
						<li>{t("overviewPointTree")}</li>
						<li>{t("overviewPointRefs")}</li>
						<li>{t("overviewPointShared")}</li>
					</ul>
				</Stack>

				<Stack className={styles["card"]} gap="small">
					<Heading level={3} size={5}>
						{t("layoutHeading")}
					</Heading>
					<div className={styles["comparison"]}>
						<div className={styles["block"]}>
							<span className={styles["blockLabel"]}>
								{t("layoutFlatLabel")}
							</span>
							<CodeSnippet className={styles["snippet"]}>
								{FLAT_LAYOUT_EXAMPLE}
							</CodeSnippet>
						</div>
						<div className={styles["block"]}>
							<span className={styles["blockLabel"]}>
								{t("layoutHierarchicalLabel")}
							</span>
							<CodeSnippet className={styles["snippet"]}>
								{HIERARCHICAL_LAYOUT_EXAMPLE}
							</CodeSnippet>
						</div>
					</div>
				</Stack>

				<Stack className={styles["card"]} gap="small">
					<div className={styles["blockHead"]}>
						<Heading level={3} size={5}>
							{t("migrateHeading")}
						</Heading>
						<CopyButton
							aria-label={t("copyPrompt")}
							copiedLabel={t("copiedPrompt")}
							density="compact"
							errorLabel={t("copyFailed")}
							value={MIGRATE_SKILLS_PROMPT}
						>
							{t("copyPrompt")}
						</CopyButton>
					</div>
					<Text className={styles["note"]}>{t("migrateBody")}</Text>
					<div className={styles["block"]}>
						<span className={styles["blockLabel"]}>
							{t("migratePromptLabel")}
						</span>
						<CodeSnippet className={styles["snippet"]}>
							{MIGRATE_SKILLS_PROMPT}
						</CodeSnippet>
					</div>
				</Stack>
			</details>
		</Stack>
	);
}
