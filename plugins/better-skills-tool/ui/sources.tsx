import { IconButton, Stack } from "@earendil-works/elanor-react";
import { idOf } from "@earendil-works/pi-roam/v1";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import {
	ActionRow,
	CheckIcon,
	ConfirmSheet,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	SettingsIcon,
	type ThingSettingsProps,
	UndoIcon,
	useAction,
	useLinks,
	useMessages,
	useThing,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { SkillsSettingsKind } from "../contract.ts";
import { skillsPlugin } from "../plugin.ts";

export const sourceMessages = skillsPlugin.messages(
	{
		en: {
			native: "Roam Skills settings",
			loading: "Reading Roam Skills settings…",
			unavailable: "You can’t view Roam Skills settings here.",
			missing:
				"Without Roam Skills settings, file sources and project skill documents are off.",
			home: "Home folder skills",
			project: "Project skills",
			documents: "Also controls project skill documents.",
			on: "On",
			off: "Off",
			exceptions: "Saved exceptions",
			legacy: "Outside Git, skip .agents/skills in parent folders",
			fallback:
				"If ~/.config/pi/skills is missing or empty, try ~/.pi/agent/skills",
			reset: "Reset to Roam defaults",
			resetTitle: "Reset skill sources?",
			resetText:
				"This clears custom paths and exclusions. Roam’s switches stay as they are.",
			resetLegacy:
				"Better Skills will stop using ~/.pi/agent/skills as a fallback. Outside Git, it will also check parent folders for .agents/skills up to the filesystem root.",
			agentsExcluded: "Skip ~/.agents/skills",
			projectExcluded: "Skip project skill files",
			includeAgents: "Remove the ~/.agents/skills exclusion",
			includeProject: "Remove the project file exclusion",
			paths: "Custom directories",
			homeOff: "Inactive: home folder skills are off in Roam.",
			projectOff: "Inactive: project skills are off in Roam.",
			projectBlocked: "Inactive: project files are excluded here.",
			noSettings: "Inactive without Roam Skills settings.",
			unknown: "Roam Skills status unknown.",
			homePath: "Home folder",
			projectPath: "Project",
			homeDefault: "Defaults: ~/.config/pi/skills and ~/.agents/skills.",
			homeExcluded: "Default: ~/.config/pi/skills.",
			projectDefault:
				"Default: .pi/skills in the working folder. A custom path doesn’t replace .agents/skills.",
			pathsNote: "These are configured paths. Roam doesn’t check them here.",
			resetHome: "Restore the default home directories",
			resetProject: "Restore the default project directory",
			saveHome: "Save the home directory",
			saveProject: "Save the project directory",
		},
	},
	"sources",
);

type Props = ThingSettingsProps<typeof SkillsSettingsKind>;
const SWITCHES = ["user", "project"] as const;

export function useNativeSkills({ workspace }: Pick<Props, "workspace">) {
	const links = useLinks();
	const list = useThings(workspace, { kind: SkillsKind });
	const row =
		list.kind === "ready"
			? list.rows.findLast((each) => !each.hidden)
			: undefined;
	const thing = row && idOf(SkillsKind, row);
	const hold = useThing(SkillsKind, workspace, thing, SWITCHES);

	return { list, row, thing, hold, workspace, links };
}

function NativeSkills({
	list,
	row,
	thing,
	hold,
	workspace,
	links,
}: ReturnType<typeof useNativeSkills>) {
	const { t } = useMessages(sourceMessages);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "loading") return <RowNote>{t("loading")}</RowNote>;
	if (list.kind === "unavailable") return <RowNote>{t("unavailable")}</RowNote>;
	if (!thing || !row) return <RowNote>{t("missing")}</RowNote>;
	return (
		<>
			<RowList>
				<ValueRow
					label={t("native")}
					Icon={SettingsIcon}
					href={links.href(
						{ kind: "thing", workspace: row.from ?? workspace, thing },
						{ kind: "settings" },
					)}
				/>
				{hold.kind === "ready" ? (
					<>
						<ValueRow
							label={t("home")}
							value={t(hold.held.data.user ? "on" : "off")}
						/>
						<ValueRow
							label={t("project")}
							description={t("documents")}
							value={t(hold.held.data.project ? "on" : "off")}
						/>
					</>
				) : null}
			</RowList>
			{hold.kind === "failed" && <ErrorLine text={hold.error} />}
			{(hold.kind === "loading" || hold.kind === "unavailable") && (
				<RowNote>{t(hold.kind)}</RowNote>
			)}
		</>
	);
}

function PathRow({
	home,
	description,
	saved,
	pending,
	save,
}: {
	home: boolean;
	description: string;
	saved: string;
	pending: boolean;
	save: ((path: string) => void) | undefined;
}) {
	const { t } = useMessages(sourceMessages);
	const [draft, setDraft] = useState(saved);
	const label = t(home ? "homePath" : "projectPath");
	if (!save)
		return (
			<ValueRow
				label={label}
				description={
					<>
						{saved && (
							<>
								{saved}
								<br />
							</>
						)}
						{description}
					</>
				}
			/>
		);
	const changed = draft.trim() !== saved;
	const title =
		changed && draft.trim()
			? t(home ? "saveHome" : "saveProject")
			: t(home ? "resetHome" : "resetProject");
	return (
		<InputRow
			label={label}
			description={description}
			value={draft}
			onChange={setDraft}
			end={
				changed || saved ? (
					<IconButton
						aria-label={title}
						title={title}
						disabled={pending}
						onClick={() => save(changed ? draft.trim() : "")}
					>
						{changed && draft.trim() ? <CheckIcon /> : <UndoIcon />}
					</IconButton>
				) : null
			}
		/>
	);
}

export function SourceSettings({
	native,
	thing,
	held,
	readOnly,
	kept,
}: Props & { native: ReturnType<typeof useNativeSkills> }) {
	const { t } = useMessages(sourceMessages);
	const action = useAction(held);

	const switches =
		native.hold.kind === "ready" ? native.hold.held.data : undefined;
	const unavailable =
		native.list.kind === "ready" && !native.thing
			? t("noSettings")
			: t("unknown");
	const read = held.can.configure;
	const edit = readOnly || kept ? undefined : read;
	const globalRoot = useWatch(read?.globalRoot);
	const sessionRoot = useWatch(read?.sessionRoot);
	const includeProject = useWatch(read?.includeProjectSkills);
	const excludeAgents = useWatch(read?.excludeUserAgentsSkills);
	const legacy = useWatch(read?.legacyDiscovery);
	const [confirming, setConfirming] = useState(false);
	const exceptions = legacy || excludeAgents || includeProject === false;
	const reset = (source: "agents" | "project") => {
		if (!edit) return undefined;
		const title = t(source === "agents" ? "includeAgents" : "includeProject");
		const onClick = () =>
			void action.run((ctx) =>
				source === "agents"
					? edit.setExcludeUserAgentsSkills({ excluded: false }, ctx)
					: edit.setIncludeProjectSkills({ enabled: true }, ctx),
			);
		return (
			<IconButton
				aria-label={title}
				title={title}
				disabled={action.pending}
				onClick={onClick}
			>
				<UndoIcon />
			</IconButton>
		);
	};
	const savePath = (field: "globalRoot" | "sessionRoot") => {
		if (!edit || globalRoot === undefined || sessionRoot === undefined)
			return undefined;
		return (path: string) =>
			void action.run((ctx) =>
				edit.setPaths({ globalRoot, sessionRoot, [field]: path }, ctx),
			);
	};
	return (
		<Stack gap="small">
			<NativeSkills {...native} />
			{exceptions && (
				<>
					<RowHeading>{t("exceptions")}</RowHeading>
					<RowList>
						{legacy && globalRoot === "" && <ValueRow label={t("fallback")} />}
						{legacy && <ValueRow label={t("legacy")} />}
						{excludeAgents && (
							<ValueRow label={t("agentsExcluded")} control={reset("agents")} />
						)}
						{includeProject === false && (
							<ValueRow
								label={t("projectExcluded")}
								control={reset("project")}
							/>
						)}
					</RowList>
				</>
			)}
			{globalRoot !== undefined && sessionRoot !== undefined && (
				<>
					<details open={!!(globalRoot || sessionRoot)}>
						<summary>{t("paths")}</summary>
						<RowList>
							<PathRow
								key={thing + ":home:" + globalRoot}
								home
								saved={globalRoot}
								pending={action.pending}
								description={
									!switches
										? unavailable
										: !switches.user
											? t("homeOff")
											: t(excludeAgents ? "homeExcluded" : "homeDefault")
								}
								save={savePath("globalRoot")}
							/>
							<PathRow
								key={thing + ":project:" + sessionRoot}
								home={false}
								saved={sessionRoot}
								pending={action.pending}
								description={
									!switches
										? unavailable
										: !switches.project
											? t("projectOff")
											: includeProject === false
												? t("projectBlocked")
												: t("projectDefault")
								}
								save={savePath("sessionRoot")}
							/>
						</RowList>
						<RowNote>{t("pathsNote")}</RowNote>
					</details>
					{edit && (exceptions || globalRoot || sessionRoot) && (
						<RowList>
							<ActionRow
								Icon={UndoIcon}
								label={t("reset")}
								disabled={action.pending}
								onChoose={() => setConfirming(true)}
							/>
						</RowList>
					)}
				</>
			)}
			{confirming && edit && (
				<ConfirmSheet
					title={t("resetTitle")}
					act={t("reset")}
					text={
						<>
							{t("resetText")}
							{legacy && <> {t("resetLegacy")}</>}
						</>
					}
					onConfirm={(ctx) => edit.resetSources({}, ctx)}
					onClose={() => setConfirming(false)}
				/>
			)}
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
