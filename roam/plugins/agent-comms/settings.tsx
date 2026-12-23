// Settings and make views for `CommsSettingsKind` (Elanor `RowList`, `SwitchRow`, `PickRow`).

import { Stack, Tabs } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	COMMS_SWITCHES,
	type CommsChange,
	CommsSettingsKind,
	type CommsSwitch,
	DEFAULT_IDLE_ROLLOVER_MINUTES,
	DEFAULT_REMINDER_TOKENS,
	IDLE_ROLLOVER_PRESETS,
	type NewWindowRequests,
	type RolloverTailMode,
} from "./contract.ts";
import { TASK_BOUNDARY_PRESETS } from "./shared/settings.ts";
import { messages } from "./messages.ts";

const LABELS: Readonly<
	Record<
		CommsSwitch,
		"toolNotes" | "toolHistory" | "toolNewContext" | "toolBoard"
	>
> = {
	notes: "toolNotes",
	history: "toolHistory",
	"new-context": "toolNewContext",
	board: "toolBoard",
};

const DESCS: Readonly<
	Record<
		CommsSwitch,
		"toolNotesLine" | "toolHistoryLine" | "toolNewContextLine" | "toolBoardLine"
	>
> = {
	notes: "toolNotesLine",
	history: "toolHistoryLine",
	"new-context": "toolNewContextLine",
	board: "toolBoardLine",
};

type Fields = {
	readonly disabled: CommsSwitch[];
	readonly taskBoundaryReminderTokens: number;
	readonly idleRolloverMinutes: number;
	readonly rolloverTail: RolloverTailMode;
	readonly newWindowRequests: NewWindowRequests;
	readonly normalCompaction: boolean;
	readonly taskCompletionRollover: boolean;
	readonly rankedHistorySearch: boolean;
	readonly noteSaveMarkers: boolean;
	readonly shareSubagentContext: boolean;
};

const FIRST: Fields = {
	disabled: [],
	taskBoundaryReminderTokens: DEFAULT_REMINDER_TOKENS,
	idleRolloverMinutes: DEFAULT_IDLE_ROLLOVER_MINUTES,
	rolloverTail: "off",
	newWindowRequests: "unrestricted",
	normalCompaction: false,
	taskCompletionRollover: false,
	rankedHistorySearch: false,
	noteSaveMarkers: false,
	shareSubagentContext: false,
};

const READ = [
	"disabled",
	"taskBoundaryReminderTokens",
	"idleRolloverMinutes",
	"rolloverTail",
	"newWindowRequests",
	"normalCompaction",
	"taskCompletionRollover",
	"rankedHistorySearch",
	"noteSaveMarkers",
	"shareSubagentContext",
] as const;

type Props = MakeProps<Partial<Fields>>;

/** Make form for `CommsSettingsKind`. */
export function CommsSettingsMake({ overrides, ...props }: Props) {
	return overrides === undefined ? (
		<MakeForm {...props} start={FIRST} />
	) : (
		<FromThing {...props} thing={overrides} />
	);
}

function FromThing({ thing, ...props }: Props & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		CommsSettingsKind,
		props.workspace,
		thing,
		READ,
		(data): Fields => ({
			disabled: data.disabled,
			taskBoundaryReminderTokens: data.taskBoundaryReminderTokens,
			idleRolloverMinutes: data.idleRolloverMinutes,
			rolloverTail: data.rolloverTail,
			newWindowRequests: data.newWindowRequests,
			normalCompaction: data.normalCompaction,
			taskCompletionRollover: data.taskCompletionRollover,
			rankedHistorySearch: data.rankedHistorySearch,
			noteSaveMarkers: data.noteSaveMarkers,
			shareSubagentContext: data.shareSubagentContext,
		}),
		FIRST,
	);
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

function MakeForm({
	blocked,
	onState,
	prefill,
	start,
}: Props & { readonly start: Fields }) {
	const [fields, setFields] = useState<Fields>({ ...start, ...prefill });
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				disabled: [...fields.disabled],
				taskBoundaryReminderTokens: fields.taskBoundaryReminderTokens,
				idleRolloverMinutes: fields.idleRolloverMinutes,
				rolloverTail: fields.rolloverTail,
				newWindowRequests: fields.newWindowRequests,
				normalCompaction: fields.normalCompaction,
				taskCompletionRollover: fields.taskCompletionRollover,
				rankedHistorySearch: fields.rankedHistorySearch,
				noteSaveMarkers: fields.noteSaveMarkers,
				shareSubagentContext: fields.shareSubagentContext,
			},
		}),
		[fields],
	);
	return (
		<CommsRows
			fields={fields}
			onChange={(patch) => setFields({ ...fields, ...patch })}
			onSwitch={
				blocked
					? undefined
					: (tool, on) =>
							setFields({
								...fields,
								disabled: on
									? fields.disabled.filter((n) => n !== tool)
									: [...fields.disabled, tool],
							})
			}
			row={CheckRow}
		/>
	);
}

/** Settings panel for `CommsSettingsKind`. */
export function CommsSettingsPanel({
	held,
	readOnly,
}: ThingSettingsProps<typeof CommsSettingsKind>) {
	const disabled = useWatch(held.can.read?.disabled);
	const taskBoundaryReminderTokens = useWatch(
		held.can.read?.taskBoundaryReminderTokens,
	);
	const idleRolloverMinutes = useWatch(held.can.read?.idleRolloverMinutes);
	const rolloverTail = useWatch(held.can.read?.rolloverTail);
	const newWindowRequests = useWatch(held.can.read?.newWindowRequests);
	const normalCompaction = useWatch(held.can.read?.normalCompaction);
	const taskCompletionRollover = useWatch(
		held.can.read?.taskCompletionRollover,
	);
	const rankedHistorySearch = useWatch(held.can.read?.rankedHistorySearch);
	const noteSaveMarkers = useWatch(held.can.read?.noteSaveMarkers);
	const shareSubagentContext = useWatch(held.can.read?.shareSubagentContext);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	if (
		disabled === undefined ||
		taskBoundaryReminderTokens === undefined ||
		idleRolloverMinutes === undefined ||
		rolloverTail === undefined ||
		newWindowRequests === undefined ||
		normalCompaction === undefined ||
		taskCompletionRollover === undefined ||
		rankedHistorySearch === undefined ||
		noteSaveMarkers === undefined ||
		shareSubagentContext === undefined
	) {
		return null;
	}
	return (
		<Stack aria-busy={action.pending} gap="small">
			<CommsRows
				tabs
				{...(action.error !== undefined && { error: action.error })}
				fields={{
					disabled,
					taskBoundaryReminderTokens,
					idleRolloverMinutes,
					rolloverTail,
					newWindowRequests,
					normalCompaction,
					taskCompletionRollover,
					rankedHistorySearch,
					noteSaveMarkers,
					shareSubagentContext,
				}}
				onChange={
					edit === undefined
						? undefined
						: (patch) => void action.run((ctx) => edit.configure(patch, ctx))
				}
				onSwitch={
					edit === undefined || action.pending
						? undefined
						: (tool, on) =>
								void action.run((ctx) => edit.switchTool({ tool, on }, ctx))
				}
			/>
		</Stack>
	);
}

function CommsRows({
	fields,
	error,
	onSwitch,
	onChange,
	row: Row = SwitchRow,
	tabs = false,
}: {
	readonly fields: Fields;
	readonly error?: string;
	readonly onSwitch: ((tool: CommsSwitch, on: boolean) => void) | undefined;
	readonly onChange: ((patch: CommsChange) => void) | undefined;
	readonly row?: typeof CheckRow;
	readonly tabs?: boolean;
}) {
	const { t } = useMessages(messages);
	const sections = [
		{
			id: "tools",
			title: t("headingTools"),
			rows: (
				<>
					{COMMS_SWITCHES.map((tool) => (
						<Row
							checked={!fields.disabled.includes(tool)}
							description={t(DESCS[tool])}
							key={tool}
							label={t(LABELS[tool])}
							{...(onSwitch && {
								onChange: (on: boolean) => onSwitch(tool, on),
							})}
						/>
					))}
				</>
			),
		},
		{
			id: "rollover",
			title: t("headingRollover"),
			rows: (
				<>
					<PickRow
						label={t("reminderTokens")}
						{...(onChange && {
							onPick: (val: string) =>
								onChange({ taskBoundaryReminderTokens: Number(val) }),
						})}
						options={[
							...new Set([
								...TASK_BOUNDARY_PRESETS,
								fields.taskBoundaryReminderTokens,
							]),
						]
							.sort((a, b) => a - b)
							.map((tokens) => ({
								value: String(tokens),
								label:
									tokens === 0
										? t("minutesOff")
										: tokens % 1000 === 0
											? `${tokens / 1000}k`
											: String(tokens),
							}))}
						presentation="dropdown"
						value={String(fields.taskBoundaryReminderTokens)}
					/>
					<PickRow
						label={t("idleRollover")}
						{...(onChange && {
							onPick: (val: string) =>
								onChange({ idleRolloverMinutes: Number(val) }),
						})}
						options={IDLE_ROLLOVER_PRESETS.map((m) => ({
							value: String(m),
							label: m === 0 ? t("minutesOff") : t("minutesValue", m),
						}))}
						presentation="dropdown"
						value={String(fields.idleRolloverMinutes)}
					/>
					<PickRow
						label={t("rolloverTail")}
						description={t("rolloverTailLine")}
						{...(onChange && {
							onPick: (val: RolloverTailMode) =>
								onChange({ rolloverTail: val }),
						})}
						options={[
							{ value: "off" as const, label: t("rolloverTailOff") },
							{
								value: "conversation" as const,
								label: t("rolloverTailConversation"),
							},
							{ value: "full" as const, label: t("rolloverTailFull") },
						]}
						presentation="dropdown"
						value={fields.rolloverTail}
					/>
					<PickRow
						label={t("newWindowRequests")}
						{...(onChange && {
							onPick: (val: NewWindowRequests) =>
								onChange({ newWindowRequests: val }),
						})}
						options={[
							{
								value: "unrestricted" as const,
								label: t("newWindowUnrestricted"),
							},
							{ value: "off" as const, label: t("newWindowOff") },
						]}
						presentation="dropdown"
						value={fields.newWindowRequests}
					/>
					<Row
						checked={fields.normalCompaction}
						description={t("normalCompactionLine")}
						label={t("normalCompaction")}
						{...(onChange && {
							onChange: (normalCompaction: boolean) =>
								onChange({ normalCompaction }),
						})}
					/>
					<Row
						checked={fields.taskCompletionRollover}
						description={t("taskCompletionRolloverLine")}
						label={t("taskCompletionRollover")}
						{...(onChange && {
							onChange: (on: boolean) =>
								onChange({ taskCompletionRollover: on }),
						})}
					/>
				</>
			),
		},
		{
			id: "notes",
			title: t("headingNotes"),
			rows: (
				<>
					<Row
						checked={fields.rankedHistorySearch}
						description={t("rankedHistorySearchLine")}
						label={t("rankedHistorySearch")}
						{...(onChange && {
							onChange: (on: boolean) => onChange({ rankedHistorySearch: on }),
						})}
					/>
					<Row
						checked={fields.noteSaveMarkers}
						description={t("noteSaveMarkersLine")}
						label={t("noteSaveMarkers")}
						{...(onChange && {
							onChange: (on: boolean) => onChange({ noteSaveMarkers: on }),
						})}
					/>
					<Row
						checked={fields.shareSubagentContext}
						description={t("shareSubagentContextLine")}
						label={t("shareSubagentContext")}
						{...(onChange && {
							onChange: (on: boolean) => onChange({ shareSubagentContext: on }),
						})}
					/>
				</>
			),
		},
	];
	const failed = error !== undefined && <ErrorLine text={error} />;
	// Making new settings is one form. Afterwards each part has its tab.
	if (!tabs)
		return (
			<>
				{sections.map(({ id, title, rows }) => (
					<Stack gap="xxSmall" key={id}>
						<RowHeading>{title}</RowHeading>
						<RowList>{rows}</RowList>
					</Stack>
				))}
				{failed}
			</>
		);
	return (
		<Tabs.Root defaultValue="tools">
			<Stack gap="small">
				<Tabs.List aria-label={t("kindTitle")}>
					{sections.map(({ id, title }) => (
						<Tabs.Tab key={id} value={id}>
							{title}
						</Tabs.Tab>
					))}
					<Tabs.Indicator />
				</Tabs.List>
				{sections.map(({ id, rows }) => (
					<Tabs.Panel key={id} value={id}>
						<RowList>{rows}</RowList>
					</Tabs.Panel>
				))}
				{failed}
			</Stack>
		</Tabs.Root>
	);
}
