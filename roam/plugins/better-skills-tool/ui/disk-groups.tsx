// Skills in files: read here, changed where they live, or copied into Roam.
import { IconButton } from "@earendil-works/elanor-react";
import {
	type Context,
	PI_WORKSPACE,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type MachineId,
	ThisDevice,
} from "@earendil-works/pi-roam/v1/environments";
import {
	CheckIcon,
	ConfirmPopover,
	DownloadIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	RefreshIcon,
	useAction,
	useHeld,
	useMakeIn,
	useMessages,
	useThings,
	useWorkspace,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { type DiskSkill, DiskSkills } from "../disk/contract.ts";
import { messages } from "../messages.ts";
import { type SkillContent, SkillKind } from "../skills/kind.ts";
import { skillName } from "../skills/name.ts";
import type { SkillRow } from "./calls.ts";
import { matches } from "./categories.ts";
import { type ProjectRow, useProjectFolder, useProjects } from "./projects.ts";
import styles from "./skills.module.css";

const READ = ["listed"] as const;

type Shared = {
	search: string;
	/** Every skill in Roam, once all are known. */
	inRoam: readonly SkillRow[] | undefined;
};

export function DiskGroups(shared: Shared) {
	const { t } = useMessages(messages);
	const projects = useProjects();
	return (
		<div className={styles["disk"]}>
			<h3 className={styles["heading"]}>{t("fromDisk")}</h3>
			{projects.map((project) => (
				<ProjectGroup key={project.workspace} project={project} {...shared} />
			))}
			<HomeGroup {...shared} />
		</div>
	);
}

function ProjectGroup({
	project,
	...shared
}: Shared & { project: ProjectRow }) {
	const at = useProjectFolder(project.workspace);
	return at ? (
		<DiskGroup
			title={project.name}
			at={{ workspace: project.workspace, ...at }}
			{...shared}
		/>
	) : null;
}

function HomeGroup(shared: Shared) {
	const { t } = useMessages(messages);
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const devices = useThings(PI_WORKSPACE, { kind: ThisDevice });
	const machine =
		devices.kind === "ready"
			? (devices.rows[0]?.thing as MachineId | undefined)
			: undefined;
	return machine && root.kind === "ready" ? (
		<DiskGroup
			title={t("fromHome")}
			at={{
				workspace: root.held.data.info.workspace,
				machine,
				folder: "",
			}}
			copiesAll
			{...shared}
		/>
	) : null;
}

/** ".claude/skills": which agent's folder it's in. The whole path is its tooltip. */
const agentFolder = (path: string) =>
	/[\\/](\.[^\\/]+(?:[\\/][^\\/]+)*?[\\/]skills)[\\/]/u.exec(path)?.[1] ?? path;

type At = { workspace: WorkspaceId; machine: MachineId; folder: string };

function DiskGroup({
	title,
	at,
	copiesAll = false,
	search,
	inRoam,
}: Shared & { title: string; at: At; copiesAll?: boolean }) {
	const { t } = useMessages(messages);
	const heading = useId();
	const rows = useId();
	const [unfolded, setUnfolded] = useState<boolean>();
	const action = useAction();
	const copies = useCopies(at);
	const hold = useHeld(DiskSkills, at, READ);
	// Somebody who may not use the machine has no disk skills to see.
	if (hold.kind === "loading" || hold.kind === "unavailable") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { plain, data } = hold.held;
	const { state, error, broken } = data.listed;
	const skills = data.listed.skills.filter(({ name, description, category }) =>
		matches(search, name, description, category),
	);
	const names = new Set(
		inRoam?.flatMap(({ name, parent }) =>
			parent === at.workspace ? [skillName(name)] : [],
		),
	);
	const missing = data.listed.skills.filter(({ name }) => !names.has(name));
	const problems = search ? [] : broken;
	if (state === "ready" && !skills.length && !problems.length) return null;
	// A search shows what it found, and a broken skill wants to be seen.
	const open = !!search || (unfolded ?? broken.length > 0);
	return (
		<section aria-labelledby={heading} className={styles["folder"]}>
			<div className={styles["foldRow"]}>
				<button
					id={heading}
					type="button"
					className={styles["fold"]}
					aria-expanded={open}
					aria-controls={rows}
					disabled={!!search}
					onClick={() => setUnfolded(!open)}
				>
					<span className={styles["name"]}>{title}</span>
					{open || state !== "ready" ? null : (
						<span className={styles["count"]}>{skills.length}</span>
					)}
					{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
				</button>
				{open && copiesAll && !search && inRoam && missing.length ? (
					<ConfirmPopover
						trigger={
							<IconButton
								hierarchy="tertiary"
								density="compact"
								aria-label={t("copyAll")}
								title={t("copyAll")}
							>
								<DownloadIcon />
							</IconButton>
						}
						title={t("copyAllTitle")}
						text={t("copyAllText")}
						act={t("copy")}
						onConfirm={(ctx) => copies.all(missing, plain.read, ctx)}
					/>
				) : null}
				{open ? (
					<IconButton
						hierarchy="tertiary"
						density="compact"
						aria-label={t("refresh")}
						title={t("refresh")}
						disabled={action.pending}
						onClick={() => void action.run((ctx) => plain.look({}, ctx))}
					>
						<RefreshIcon />
					</IconButton>
				) : null}
			</div>
			{state === "failed" ? <ErrorLine text={error} /> : null}
			{state === "looking" ? (
				<p className={styles["muted"]}>{t("looking")}</p>
			) : null}
			<ul className={styles["rows"]} id={rows} hidden={!open}>
				{problems.map(({ path, problem }) => (
					<li className={styles["row"]} key={path + problem}>
						<div className={styles["skill"]}>
							<span className={styles["broken"]}>
								<WarningIcon />
								{t("broken", path)}
							</span>
							<span className={styles["description"]}>{problem}</span>
						</div>
					</li>
				))}
				{skills.map((skill) => (
					<DiskItem
						key={skill.path}
						skill={skill}
						there={names.has(skill.name)}
						note={copies.notes.get(skill.path)}
						copy={inRoam && ((ctx) => copies.one(skill, plain.read, ctx))}
					/>
				))}
			</ul>
		</section>
	);
}

type Read = (
	args: { path: string },
	context: Context,
) => Promise<{ content: SkillContent; left: readonly string[] }>;

/** Copies into the folder's own place in Roam, and says what stayed behind. */
function useCopies(at: At) {
	const { t } = useMessages(messages);
	const makeIn = useMakeIn();
	const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map());
	const note = (path: string, text: string) =>
		setNotes((before) => new Map(before).set(path, text));
	const make = (skill: DiskSkill, content: SkillContent, context: Context) =>
		makeIn(
			at.workspace,
			SkillKind,
			{ name: skill.name, input: { ...content, category: skill.category } },
			context,
		);
	const some = (left: readonly string[]) =>
		left.length > 3
			? t("andMore", left.slice(0, 3).join(", "), left.length - 3)
			: left.join(", ");
	return {
		notes,
		async one(skill: DiskSkill, read: Read, context: Context) {
			const { content, left } = await read({ path: skill.path }, context);
			await make(skill, content, context);
			if (left.length) note(skill.path, t("copiedWithout", some(left)));
		},
		/** A copy takes the file's place for agents here, so one with parts missing would be a loss. */
		async all(skills: readonly DiskSkill[], read: Read, context: Context) {
			for (const skill of skills)
				try {
					const { content, left } = await read({ path: skill.path }, context);
					if (left.length) note(skill.path, t("notCopied", some(left)));
					else await make(skill, content, context);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					note(
						skill.path,
						error instanceof Error ? error.message : String(error),
					);
				}
		},
	};
}

function DiskItem({
	skill,
	there,
	note,
	copy,
}: {
	skill: DiskSkill;
	/** Roam has one of this name in the same place. */
	there: boolean;
	note: string | undefined;
	copy: ((context: Context) => Promise<void>) | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const label = t(there ? "inRoam" : "copyToRoam");
	return (
		<li className={styles["row"]}>
			<div className={styles["skill"]}>
				<span className={styles["name"]}>{skill.name}</span>
				<span className={styles["path"]} title={skill.path}>
					{agentFolder(skill.path)}
				</span>
				<span className={styles["description"]}>{skill.description}</span>
				{note ? <span className={styles["description"]}>{note}</span> : null}
				{action.error !== undefined && <ErrorLine text={action.error} />}
			</div>
			<IconButton
				hierarchy="tertiary"
				aria-label={label}
				title={label}
				disabled={action.pending || there || !copy}
				onClick={() => copy && void action.run(copy)}
			>
				{there ? <CheckIcon /> : <DownloadIcon />}
			</IconButton>
		</li>
	);
}
