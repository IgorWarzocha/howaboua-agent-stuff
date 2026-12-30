import { Stack } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	RowList,
	RowNote,
	ThingPart,
	useMessages,
	useThings,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { SkillsSettingsKind } from "../contract.ts";
import styles from "../skills-settings.module.css";
import { documentMessages } from "./documents-messages.ts";

function SettingsAt({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(documentMessages);
	const list = useThings(workspace, { kind: SkillsSettingsKind });
	if (list.kind === "loading") return null;
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	const current =
		list.kind === "ready" &&
		list.rows.findLast((row) => !row.hidden && row.available && row.letIn);
	if (!current) return <RowNote>{t("noSettings")}</RowNote>;
	return (
		<ThingPart
			workspace={workspace}
			thing={current.thing}
			part="Settings"
			readOnly={current.from !== null}
		/>
	);
}

// Preferences has no session context. Only ask for the children of a place the person opens.
export function SkillPreferences() {
	const { t } = useMessages(documentMessages);
	const [selected, select] = useState<WorkspaceId>(PI_WORKSPACE);
	const here = useWorkspace(selected, ["info", "children"]);
	const info = here.kind === "ready" ? here.held.data.info : undefined;
	const above = useWorkspace(info?.parent ?? undefined, ["info"]);
	if (here.kind === "loading") return null;
	if (!info || here.kind !== "ready")
		return (
			<ErrorLine
				text={here.kind === "failed" ? here.error : t("unavailable")}
			/>
		);
	const children = here.held.data.children.rows;
	const parent = above.kind === "ready" ? above.held.data.info : undefined;
	return (
		<Stack align="stretch" gap="medium">
			<RowList>
				<ValueRow
					label={t("place")}
					control={
						<select
							className={styles["select"]}
							aria-label={t("place")}
							value={info.workspace}
							onChange={(e) => select(e.target.value as WorkspaceId)}
						>
							{parent && (
								<option value={parent.workspace}>
									↑ {parent.parent ? parent.name : t("global")}
								</option>
							)}
							<option value={info.workspace}>
								{info.parent ? info.name : t("global")}
							</option>
							{[Project.name, SessionWorkspace.name].map((kind) => {
								const rows = children.filter((c) => c.kind === kind);
								return rows.length ? (
									<optgroup
										key={kind}
										label={t(kind === Project.name ? "projects" : "chats")}
									>
										{rows.map((child) => (
											<option key={child.workspace} value={child.workspace}>
												{child.name}
											</option>
										))}
									</optgroup>
								) : null;
							})}
						</select>
					}
				/>
			</RowList>
			{info.present && (
				<SettingsAt key={info.workspace} workspace={info.workspace} />
			)}
		</Stack>
	);
}
