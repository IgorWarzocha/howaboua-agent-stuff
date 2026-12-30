import { Stack } from "@earendil-works/elanor-react";
import { mayMake, Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	DocumentKind,
	DocumentView,
	type DocumentId,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	DraftIcon,
	ErrorLine,
	MenuBookIcon,
	RowHeading,
	RowList,
	RowSheet,
	SettingsIcon,
	SubdirectoryArrowRightIcon,
	useLinks,
	useMessages,
	useThings,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment, useState } from "react";
import { documentSelectors, packages } from "../catalog/packages.ts";
import { CreateDocument, EditCategory } from "./documents-create.tsx";
import { documentMessages } from "./documents-messages.ts";
import styles from "../skills-settings.module.css";
import type { useNativeSkills } from "./sources.tsx";
export { documentMessages };

type Skill = ReturnType<typeof documentSelectors>[number];
type Place = { workspace: WorkspaceId };

export function DocumentSettings({
	workspace,
	native,
}: Place & { native: ReturnType<typeof useNativeSkills> }) {
	const [filter, setFilter] = useState("*");
	const { t } = useMessages(documentMessages);
	const here = useWorkspace(workspace, ["info", "makes"]);
	const listed = useThings(workspace, { kind: DocumentKind });
	const info = here.kind === "ready" ? here.held.data.info : undefined;
	const parent = useWorkspace(info?.parent ?? undefined, ["info"]);
	if (here.kind !== "ready" || listed.kind !== "ready") {
		const state = here.kind !== "ready" ? here : listed;
		if (state.kind === "loading") return null;
		return (
			<ErrorLine
				text={state.kind === "failed" ? state.error : t("unavailable")}
			/>
		);
	}
	if (info?.parent && parent.kind === "loading") return null;
	const project =
		parent.kind === "ready" && parent.held.data.info.kind === Project.name
			? (info?.parent ?? null)
			: null;
	const documents = packages(listed.rows, project);
	const local =
		info?.kind === Pi.name
			? "global"
			: info?.kind === Project.name
				? "project"
				: "chat";
	const projectOn =
		native.hold.kind === "ready"
			? native.hold.held.data.project
			: native.list.kind === "ready" && !native.thing
				? false
				: undefined;
	const available = (s: (typeof documents)[number]) =>
		(s.from ? s.scope : local) !== "project" || projectOn;
	const skills = [
		...documentSelectors(documents.filter(available)),
		...documents
			.filter((s) => !available(s))
			.map((s) => ({ ...s, shadowed: false, selector: "" })),
	];
	const categories = [...new Set(skills.map((s) => s.category ?? ""))].sort();
	const selected = categories.includes(filter) ? filter : "*";
	const canCreate = mayMake(here.held.data.makes, DocumentKind);
	const places = ["chat", "project", "global"] as const;
	return (
		<Stack align="stretch" gap="small" key={workspace}>
			<CreateDocument workspace={workspace} skills={documents} />
			{categories.length > 0 && (
				<RowList>
					<ValueRow
						label={t("category")}
						control={
							<select
								className={styles["select"]}
								aria-label={t("category")}
								value={selected}
								onChange={(e) => setFilter(e.target.value)}
							>
								<option value="*">{t("all")}</option>
								{categories.map((c) => (
									<option value={c} key={c}>
										{c || t("uncategorised")}
									</option>
								))}
							</select>
						}
					/>
				</RowList>
			)}
			{places.map((scope) => {
				const group = skills
					.filter(
						(skill) =>
							skill.scope === scope &&
							(selected === "*" || (skill.category ?? "") === selected),
					)
					.sort((a, b) => a.title.localeCompare(b.title));
				if (!group.length) return null;
				return (
					<Fragment key={scope}>
						<RowHeading>{t(scope === "chat" ? local : scope)}</RowHeading>
						<RowList>
							{group.map((skill) => (
								<SkillRows
									key={skill.id}
									workspace={workspace}
									skill={skill}
									status={
										skill.selector
											? skill.shadowed
												? t("shadowed")
												: ""
											: t(projectOn === false ? "inactive" : "unknown")
									}
									canAdd={
										canCreate &&
										!skill.from &&
										documents.filter((s) => !s.from && s.title === skill.title)
											.length === 1
									}
								/>
							))}
						</RowList>
					</Fragment>
				);
			})}
		</Stack>
	);
}

function SkillRows({
	workspace,
	skill,
	status,
	canAdd,
}: Place & { skill: Skill; status: string; canAdd: boolean }) {
	const { t } = useMessages(documentMessages);
	const links = useLinks();
	const [selected, select] = useState<DocumentId>();
	const current =
		selected === skill.id
			? skill
			: skill.references.find((ref) => ref.id === selected);
	const target = (thing: DocumentId) => ({
		kind: "thing" as const,
		workspace,
		thing,
	});
	const subtitle = [skill.category, status].filter(Boolean).join(" · ");
	function row(id: DocumentId, label: string) {
		const primary = id === skill.id;
		return (
			<ValueRow
				key={id}
				label={
					<span title={label} className={styles["fullText"]}>
						{label}
					</span>
				}
				Icon={primary ? MenuBookIcon : SubdirectoryArrowRightIcon}
				description={primary && subtitle ? subtitle : undefined}
				href={links.href(target(id), { kind: "view", view: DocumentView })}
				more={{ label: t("actions", label), onChoose: () => select(id) }}
			/>
		);
	}
	return (
		<>
			{row(skill.id, skill.title)}
			{skill.references.map((ref) => row(ref.id, ref.path))}
			{current && (
				<RowSheet
					Icon={DraftIcon}
					title={current.title}
					line={
						<span className={styles["fullText"]}>
							{skill.selector || status}
						</span>
					}
					onClose={() => select(undefined)}
				>
					{() => (
						<RowList>
							<ValueRow
								Icon={SettingsIcon}
								label={t("settings")}
								description={t("access")}
								onChoose={() =>
									links.open(target(current.id), { kind: "settings" })
								}
							/>
							{current === skill && (
								<EditCategory workspace={workspace} skill={skill} />
							)}
							{canAdd && current === skill && (
								<CreateDocument owner={skill} workspace={workspace} />
							)}
						</RowList>
					)}
				</RowSheet>
			)}
		</>
	);
}
