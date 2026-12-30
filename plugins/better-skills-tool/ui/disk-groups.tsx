// Skills in files: read here, changed where they live, or copied into Roam.
import { IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type MachineId,
	ThisDevice,
} from "@earendil-works/pi-roam/v1/environments";
import {
	CheckIcon,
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
import { SkillKind } from "../skills/kind.ts";
import { matches } from "./categories.ts";
import { type ProjectRow, useProjectFolder, useProjects } from "./projects.ts";
import styles from "./skills.module.css";

const READ = ["listed"] as const;

export function DiskGroups({ search }: { search: string }) {
	const { t } = useMessages(messages);
	const projects = useProjects();
	return (
		<div className={styles["disk"]}>
			<h3 className={styles["heading"]}>{t("fromDisk")}</h3>
			{projects.map((project) => (
				<ProjectGroup
					key={project.workspace}
					project={project}
					search={search}
				/>
			))}
			<HomeGroup search={search} />
		</div>
	);
}

function ProjectGroup({
	project,
	search,
}: {
	project: ProjectRow;
	search: string;
}) {
	const at = useProjectFolder(project.workspace);
	return at ? (
		<DiskGroup
			title={project.name}
			at={{ workspace: project.workspace, ...at }}
			search={search}
		/>
	) : null;
}

function HomeGroup({ search }: { search: string }) {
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
			search={search}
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
	search,
}: {
	title: string;
	at: At;
	search: string;
}) {
	const { t } = useMessages(messages);
	const heading = useId();
	const rows = useId();
	const [unfolded, setUnfolded] = useState<boolean>();
	const action = useAction();
	const hold = useHeld(DiskSkills, at, READ);
	// Somebody who may not use the machine has no disk skills to see.
	if (hold.kind === "loading" || hold.kind === "unavailable") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { plain, data } = hold.held;
	const { state, error, broken } = data.listed;
	const skills = data.listed.skills.filter(({ name, description, category }) =>
		matches(search, name, description, category),
	);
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
					<DiskItem key={skill.path} skill={skill} at={at} />
				))}
			</ul>
		</section>
	);
}

function DiskItem({ skill, at }: { skill: DiskSkill; at: At }) {
	const { t } = useMessages(messages);
	const makeIn = useMakeIn();
	const action = useAction();
	const [left, setLeft] = useState<readonly string[]>();
	const hold = useHeld(DiskSkills, at, []);
	const copy = () =>
		void action.run(async (ctx) => {
			if (hold.kind !== "ready") return;
			const { content, left: without } = await hold.held.plain.read(
				{ path: skill.path },
				ctx,
			);
			await makeIn(
				at.workspace,
				SkillKind,
				{
					name: skill.name,
					input: { ...content, category: skill.category },
				},
				ctx,
			);
			setLeft(without);
		});
	return (
		<li className={styles["row"]}>
			<div className={styles["skill"]}>
				<span className={styles["name"]}>{skill.name}</span>
				<span className={styles["path"]} title={skill.path}>
					{agentFolder(skill.path)}
				</span>
				<span className={styles["description"]}>{skill.description}</span>
				{left?.length ? (
					<span className={styles["description"]}>
						{t("copiedWithout", left.join(", "))}
					</span>
				) : null}
				{action.error !== undefined && <ErrorLine text={action.error} />}
			</div>
			<IconButton
				hierarchy="tertiary"
				aria-label={t(left ? "copied" : "copyToRoam")}
				title={t(left ? "copied" : "copyToRoam")}
				disabled={action.pending || !!left}
				onClick={copy}
			>
				{left ? <CheckIcon /> : <DownloadIcon />}
			</IconButton>
		</li>
	);
}
