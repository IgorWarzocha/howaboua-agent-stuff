import {
	ActionRow,
	CheckRow,
	ErrorLine,
	RestartAltIcon,
	RowHeading,
	RowList,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import type { SkillsSettingsKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { SkillsManager } from "./skills-manager.tsx";

export function SkillsSettings({
	held,
	readOnly,
	kept,
}: ThingSettingsProps<typeof SkillsSettingsKind>) {
	const { t } = useMessages(messages);
	const configure = held.can.configure;
	const enabled = useWatch(configure?.enabled);
	const home = useWatch(configure?.globalRoot);
	const project = useWatch(configure?.sessionRoot);
	const projects = useWatch(configure?.includeProjectSkills);
	const action = useAction(held);
	const locked = readOnly || !!kept;
	const folders = [home, project].filter((path) => !!path);
	return (
		<>
			{configure && enabled !== undefined && (
				<RowList>
					<CheckRow
						label={t("enable")}
						checked={enabled}
						disabled={action.pending}
						{...(!locked && {
							onChange: (next: boolean) =>
								void action.run((ctx) =>
									configure.setEnabled({ enabled: next }, ctx),
								),
						})}
					/>
				</RowList>
			)}
			{/* Folders chosen before there were standard ones still count. */}
			{folders.length || projects === false ? (
				<>
					<RowHeading>{t("oldFolders")}</RowHeading>
					<RowList>
						{folders.map((path) => (
							<TextRow key={path} text={path ?? ""} empty="" whole />
						))}
						{locked || !configure ? null : (
							<ActionRow
								Icon={RestartAltIcon}
								label={t("resetFolders")}
								disabled={action.pending}
								onChoose={() =>
									void action.run((ctx) => configure.resetSources({}, ctx))
								}
							/>
						)}
					</RowList>
				</>
			) : null}
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<SkillsManager />
		</>
	);
}
