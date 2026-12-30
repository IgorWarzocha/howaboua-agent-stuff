import { NAME_MAX, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	InputRow,
	useWorkspace,
	useThings,
	useMessages,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	categoryProblem,
	skillDocumentName,
	type DocumentSkill,
} from "../catalog/packages.ts";
import { formMessages } from "./documents-form-messages.ts";

export function EditCategory({
	workspace,
	skill,
}: {
	workspace: WorkspaceId;
	skill: DocumentSkill;
}) {
	const origin = skill.from ?? workspace;
	const place = useWorkspace(origin, []);
	const listed = useThings(origin, { kind: DocumentKind, from: "here" });
	const ready = place.kind === "ready" ? place.held : undefined;
	const rename = ready?.can.rename;
	const action = useAction(ready);
	const { t } = useMessages(formMessages);
	const saved = skill.category ?? "";
	const [draft, setDraft] = useState<string>();
	const category = draft ?? saved;
	if (
		!rename ||
		listed.kind !== "ready" ||
		!listed.rows.some(
			(row) =>
				row.thing === skill.id && row.letIn && row.available && !row.hidden,
		)
	)
		return null;
	const fullName = skillDocumentName(skill.title, category);
	const issue = categoryProblem(category);
	const error = issue
		? t(issue)
		: fullName.length > NAME_MAX
			? t("tooLong", NAME_MAX)
			: undefined;
	const message = error ?? action.error;
	async function save() {
		if (!rename || error || category === saved) return;
		const result = await action.run((ctx) =>
			rename.renameThing({ thing: skill.id, name: fullName }, ctx),
		);
		if (result.kind === "done") setDraft(undefined);
	}
	return (
		<>
			<InputRow
				label={t("category")}
				value={category}
				onChange={setDraft}
				onSubmit={() => void save()}
			/>
			{category !== saved && (
				<ActionRow
					Icon={CheckIcon}
					label={t(category ? "save" : "clear")}
					disabled={!!error || action.pending}
					onChoose={() => void save()}
				/>
			)}
			{message && (
				<li>
					<ErrorLine text={message} />
				</li>
			)}
		</>
	);
}
