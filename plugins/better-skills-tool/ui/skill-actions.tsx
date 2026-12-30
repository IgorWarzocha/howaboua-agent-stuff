// Everything to do to a skill from its row, on a phone too, where nothing is dragged.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ConfirmSheet,
	DeleteIcon,
	EditIcon,
	FolderIcon,
	MenuBookIcon,
	MoveDialog,
	MoveUpIcon,
	OpenInNewIcon,
	PickRow,
	RowList,
	RowSheet,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { messages } from "../messages.ts";
import { SkillKind } from "../skills/kind.ts";
import { useSkillCalls } from "./calls.ts";
import { labelOf } from "./categories.ts";
import type { Shown } from "./skills-manager.tsx";
import { RepositorySheet } from "./repository-sheet.tsx";

export function SkillActions({
	row,
	category,
	categories,
	onCategory,
	onClose,
}: {
	row: Shown;
	category: string;
	categories: readonly string[];
	onCategory: (category: string) => void;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const calls = useSkillCalls();
	type Next = "move" | "repository" | "remove";
	const [next, setNext] = useState<Next>();
	// A sheet is an entry in the history: the next one opens once this one has ended.
	const chosen = useRef<Next>(undefined);
	if (next === "move")
		return (
			<MoveDialog
				moving="thing"
				from={row.parent as WorkspaceId}
				thing={row.id}
				kind={SkillKind.name}
				name={row.name}
				onClose={onClose}
			/>
		);
	if (next === "repository")
		return <RepositorySheet row={row} onClose={onClose} />;
	if (next === "remove")
		return (
			<ConfirmSheet
				title={t("removeTitle", row.name)}
				text={t("removeText")}
				act={t("remove")}
				onConfirm={(ctx) => calls.remove(row, ctx)}
				onClose={onClose}
			/>
		);
	return (
		<RowSheet
			Icon={MenuBookIcon}
			title={row.name}
			line={row.place}
			onClose={() => (chosen.current ? setNext(chosen.current) : onClose())}
			onRename={(name, ctx) => calls.rename(row, name, ctx)}
		>
			{({ close, rename }) => {
				const then = (step: Next) => () => {
					chosen.current = step;
					close();
				};
				return (
					<RowList>
						<ActionRow
							plain
							Icon={OpenInNewIcon}
							label={t("open")}
							href={links.href({
								kind: "thing",
								workspace: row.parent,
								thing: row.id,
							})}
						/>
						<PickRow
							presentation="dropdown"
							label={t("category")}
							options={["", ...categories].map((value) => ({
								value,
								label: value ? labelOf(value) : t("noCategory"),
							}))}
							value={category}
							onPick={onCategory}
						/>
						<ActionRow
							plain
							Icon={EditIcon}
							label={t("rename")}
							onChoose={rename}
						/>
						<ActionRow
							plain
							Icon={MoveUpIcon}
							label={t("move")}
							onChoose={then("move")}
						/>
						<ActionRow
							plain
							Icon={FolderIcon}
							label={t("copyToRepo")}
							onChoose={then("repository")}
						/>
						<ActionRow
							danger
							Icon={DeleteIcon}
							label={t("remove")}
							onChoose={then("remove")}
						/>
					</RowList>
				);
			}}
		</RowSheet>
	);
}
