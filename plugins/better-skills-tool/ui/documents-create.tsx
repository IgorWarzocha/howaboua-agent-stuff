import { Button, Field, TextArea } from "@earendil-works/elanor-react";
import { NAME_MAX, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	DocumentKind,
	DocumentView,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	ActionRow,
	AddIcon,
	CloseIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	PREFIX,
	referencePath,
	skillDocumentFields,
	categoryProblem,
	skillDocumentName,
	type DocumentSkill,
} from "../catalog/packages.ts";
import { documentMessages } from "./documents-messages.ts";
import { formMessages } from "./documents-form-messages.ts";
import { useDocumentScopes } from "./documents-form-scope.ts";
import styles from "./documents-form.module.css";
export { EditCategory } from "./documents-form-category.tsx";
export { formMessages };

type NewReferenceProps = { workspace: WorkspaceId; owner: DocumentSkill };
type NewSkillProps = { workspace: WorkspaceId; skills: DocumentSkill[] };
type Creation = NewReferenceProps | NewSkillProps;
type Options = ReturnType<typeof useDocumentScopes>;

export function CreateDocument(props: Creation) {
	if ("owner" in props) return <NewReference key={props.owner.id} {...props} />;
	return <NewSkill key={props.workspace} {...props} />;
}

function NewSkill(props: NewSkillProps) {
	const options = useDocumentScopes(props.workspace);
	const [open, setOpen] = useState(false);
	const { t } = useMessages(documentMessages);
	const { t: form } = useMessages(formMessages);
	if (open && options.length)
		return (
			<RowList>
				<DocumentFields
					{...props}
					options={options}
					cancel={() => setOpen(false)}
				/>
			</RowList>
		);
	return (
		<RowNote
			end={
				options.length ? (
					<Button
						density="compact"
						hierarchy="secondary"
						iconStart={<AddIcon />}
						onClick={() => setOpen(true)}
					>
						{form("newSkill")}
					</Button>
				) : undefined
			}
		>
			{t(props.skills.length ? "title" : "empty")}
		</RowNote>
	);
}

function NewReference(props: NewReferenceProps) {
	const [open, setOpen] = useState(false);
	const { t } = useMessages(documentMessages);
	return open ? (
		<DocumentFields {...props} options={[]} cancel={() => setOpen(false)} />
	) : (
		<ActionRow
			Icon={AddIcon}
			label={t("newReference")}
			onChoose={() => setOpen(true)}
		/>
	);
}

function DocumentFields(
	props: Creation & { options: Options; cancel: () => void },
) {
	const { workspace, options } = props;
	const { t } = useMessages(documentMessages);
	const { t: form } = useMessages(formMessages);
	const action = useAction();
	const makeIn = useMakeIn();
	const links = useLinks();
	const [draft, setDraft] = useState("");
	const [category, setCategory] = useState("");
	const [markdown, setMarkdown] = useState("");
	const [scope, setScope] = useState(workspace);
	const owner = "owner" in props ? props.owner : undefined;
	const name = draft.trim();
	const title = owner
		? PREFIX + owner.title + "/references/" + name
		: skillDocumentName(name, category);
	const target = owner
		? (owner.from ?? workspace)
		: options.find((o) => o.value === scope)?.value;
	function problem() {
		if (title.length > NAME_MAX) return form("tooLong", NAME_MAX);
		if ("owner" in props) {
			const path = referencePath(name);
			if (name && !path) return t("invalidPath");
			if (props.owner.references.some((ref) => ref.path === path))
				return t("duplicate");
		} else {
			if (name.includes("/references/")) return t("invalidTitle");
			if (skillDocumentFields(name).category) return form("invalidTitle");
			const issue = categoryProblem(category);
			if (issue) return form(issue);
			if (
				props.skills.some(
					(skill) =>
						(skill.from ?? workspace) === target && skill.title === name,
				)
			)
				return t("duplicate");
		}
		return undefined;
	}
	const error = problem();
	const message = error ?? action.error;
	async function create() {
		if (!target || !name || error) return;
		const result = await action.run((ctx) =>
			makeIn(
				target,
				DocumentKind,
				{ name: title, input: owner ? {} : { markdown } },
				ctx,
			),
		);
		if (result.kind === "done") {
			props.cancel();
			links.open(
				{ kind: "thing", workspace: target, thing: result.value.thing },
				{ kind: "view", view: DocumentView },
			);
		}
	}
	return (
		<>
			<InputRow
				label={t(owner ? "path" : "name")}
				value={draft}
				onChange={setDraft}
				{...(owner && { onSubmit: () => void create() })}
			/>
			{!owner && (
				<>
					<InputRow
						label={form("category")}
						value={category}
						onChange={setCategory}
					/>
					<PickRow
						label={form("scope")}
						options={options}
						value={scope}
						placeholder={form("choose")}
						onPick={setScope}
					/>
					<li className={styles["instructions"]}>
						<Field.Root>
							<Field.Label>{form("instructions")}</Field.Label>
							<TextArea rows={6} value={markdown} onValueChange={setMarkdown} />
						</Field.Root>
					</li>
				</>
			)}
			{message && (
				<li>
					<ErrorLine text={message} />
				</li>
			)}
			<ActionRow
				Icon={AddIcon}
				disabled={!target || !name || !!error || action.pending}
				label={t("create")}
				onChoose={() => void create()}
			/>
			<ActionRow
				plain
				Icon={CloseIcon}
				disabled={action.pending}
				label={t("cancel")}
				onChoose={props.cancel}
			/>
		</>
	);
}
