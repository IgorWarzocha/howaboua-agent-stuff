// Copy to a repository: the projects that have a folder, one press each.
import {
	ActionRow,
	CheckIcon,
	ConfirmSheet,
	ErrorLine,
	FolderIcon,
	RowList,
	RowNote,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DiskSkills } from "../disk/contract.ts";
import { messages } from "../messages.ts";
import { type SkillRow, useSkillCalls } from "./calls.ts";
import {
	type Folder,
	type ProjectRow,
	useProjectFolder,
	useProjects,
} from "./projects.ts";

export function RepositorySheet({
	row,
	onClose,
}: {
	row: SkillRow;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const projects = useProjects();
	return (
		<RowSheet
			Icon={FolderIcon}
			title={t("copyToRepo")}
			line={row.name}
			onClose={onClose}
		>
			{() => (
				<RowList>
					{projects.length ? (
						projects.map((project) => (
							<ProjectChoice
								key={project.workspace}
								project={project}
								row={row}
							/>
						))
					) : (
						<RowNote>{t("noRepos")}</RowNote>
					)}
				</RowList>
			)}
		</RowSheet>
	);
}

function ProjectChoice({
	project,
	row,
}: {
	project: ProjectRow;
	row: SkillRow;
}) {
	const folder = useProjectFolder(project.workspace);
	return folder ? (
		<FolderChoice project={project} folder={folder} row={row} />
	) : null;
}

function FolderChoice({
	project,
	folder,
	row,
}: {
	project: ProjectRow;
	folder: Folder;
	row: SkillRow;
}) {
	const { t } = useMessages(messages);
	const calls = useSkillCalls();
	const action = useAction();
	const [state, setState] = useState<"asking" | "copied">();
	const hold = useHeld(
		DiskSkills,
		{ workspace: project.workspace, ...folder },
		[],
	);
	if (hold.kind !== "ready") return null;
	const { plain } = hold.held;
	const copy = async (
		replace: boolean,
		ctx: Parameters<typeof calls.read>[1],
	) => {
		const content = await calls.read(row, ctx);
		const { written } = await plain.write(
			{ title: row.name, content, replace },
			ctx,
		);
		setState(written ? "copied" : "asking");
	};
	return (
		<>
			<ActionRow
				plain
				Icon={state === "copied" ? CheckIcon : FolderIcon}
				label={
					state === "copied" ? project.name + " · " + t("copied") : project.name
				}
				disabled={action.pending}
				onChoose={() => void action.run((ctx) => copy(false, ctx))}
			/>
			{action.error !== undefined && (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
			{state === "asking" && (
				<ConfirmSheet
					title={t("replaceTitle", row.name)}
					text={t("replaceText")}
					act={t("replace")}
					onConfirm={(ctx) => copy(true, ctx)}
					onClose={() =>
						setState((now) => (now === "copied" ? now : undefined))
					}
				/>
			)}
		</>
	);
}
