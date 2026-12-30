// One category: its skills, a place to drop more, and its name to change.
import { Heading, IconButton, Text } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	EditIcon,
	MoreHorizIcon,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type DragEvent, useId, useState } from "react";
import { messages } from "../messages.ts";
import { categoryOf, labelOf } from "./categories.ts";
import type { Shown } from "./skills-manager.tsx";
import { focusOnOpen } from "./focus.ts";
import styles from "./skills.module.css";

const DRAGGED = "application/x-roam-skill";

type GroupProps = {
	category: string;
	skills: readonly Shown[];
	/** The only group and it has no name: a heading would say nothing. */
	single: boolean;
	pending: boolean;
	onDrop: (skill: string) => void;
	onOpen: (skill: Shown) => void;
	onRename: (category: string) => void;
	onRemove: () => void;
};

export function CategoryGroup(props: GroupProps) {
	const { category, skills, single, pending } = props;
	const { t } = useMessages(messages);
	const heading = useId();
	const [over, setOver] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const label = category ? labelOf(category) : t("noCategory");
	const takes = (event: DragEvent) =>
		event.dataTransfer.types.includes(DRAGGED) && !pending;
	return (
		// By keyboard, a skill's own menu changes its category.
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
		<section
			aria-labelledby={single ? undefined : heading}
			className={styles["group"]}
			data-over={over || undefined}
			onDragOver={(event) => {
				if (!takes(event)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";
				setOver(true);
			}}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null))
					setOver(false);
			}}
			onDrop={(event) => {
				setOver(false);
				if (!takes(event)) return;
				event.preventDefault();
				props.onDrop(event.dataTransfer.getData(DRAGGED));
			}}
		>
			{single ? null : (
				<div className={styles["groupHead"]}>
					{renaming ? (
						<CategoryName
							label={label}
							done={(to) => {
								setRenaming(false);
								if (to) props.onRename(to);
							}}
						/>
					) : (
						<Heading id={heading} className={styles["groupTitle"]} level={3}>
							{label}
						</Heading>
					)}
					{category && !renaming ? (
						<IconButton
							hierarchy="tertiary"
							density="compact"
							aria-label={t("renameCategory", label)}
							title={t("renameCategory", label)}
							disabled={pending}
							onClick={() => setRenaming(true)}
						>
							<EditIcon />
						</IconButton>
					) : null}
					{category && !skills.length ? (
						<IconButton
							hierarchy="tertiary"
							density="compact"
							aria-label={t("removeCategory", label)}
							title={t("removeCategory", label)}
							onClick={props.onRemove}
						>
							<CloseIcon />
						</IconButton>
					) : null}
				</div>
			)}
			{skills.length ? (
				<ul className={styles["rows"]}>
					{skills.map((skill) => (
						<SkillItem key={skill.id} skill={skill} onOpen={props.onOpen} />
					))}
				</ul>
			) : (
				<Text className={styles["drop"]}>{t("dropHere")}</Text>
			)}
		</section>
	);
}

function SkillItem({
	skill,
	onOpen,
}: {
	skill: Shown;
	onOpen: (skill: Shown) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
		<li
			className={styles["row"]}
			draggable
			onDragStart={(event) => {
				event.dataTransfer.setData(DRAGGED, skill.id);
				event.dataTransfer.effectAllowed = "move";
			}}
		>
			<a
				className={styles["skill"]}
				// The row is what's dragged, not its address.
				draggable={false}
				href={links.href({
					kind: "thing",
					workspace: skill.parent,
					thing: skill.id,
				})}
			>
				<span className={styles["name"]}>{skill.name}</span>
				<span className={styles["place"]} title={skill.place}>
					{skill.place}
				</span>
				{skill.description ? (
					<span className={styles["description"]}>{skill.description}</span>
				) : null}
			</a>
			<IconButton
				hierarchy="tertiary"
				aria-label={t("actions", skill.name)}
				title={t("actions", skill.name)}
				onClick={() => onOpen(skill)}
			>
				<MoreHorizIcon />
			</IconButton>
		</li>
	);
}

function CategoryName({
	label,
	done,
}: {
	label: string;
	done: (category?: string) => void;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState(label);
	return (
		<input
			className={styles["categoryName"]}
			aria-label={t("categoryName")}
			ref={focusOnOpen}
			value={name}
			onChange={(event) => setName(event.target.value)}
			onBlur={() => done(categoryOf(name))}
			onKeyDown={(event) => {
				if (event.key === "Enter") event.currentTarget.blur();
				if (event.key === "Escape") {
					event.stopPropagation();
					done();
				}
			}}
		/>
	);
}
