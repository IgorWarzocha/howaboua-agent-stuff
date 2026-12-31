import { Stack } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { MANAGE } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { ManageRow } from "@earendil-works/pi-roam/v1/web/harness";
import { useState } from "react";
import { RoutinesKind, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";

const tools = [...SWITCHES, MANAGE] as const;
type Tool = (typeof tools)[number];
type Make = MakeProps<{ readonly disabled: Tool[] }>;
type Settings = ThingSettingsProps<typeof RoutinesKind>;
const allOn: readonly Tool[] = [];
const fields = ["disabled"] as const;

export function RoutinesMake({ overrides, ...props }: Make) {
	return overrides === undefined ? (
		<Draft {...props} start={allOn} />
	) : (
		<Override {...props} thing={overrides} />
	);
}

function Override({ thing, ...props }: Make & { thing: ThingId }) {
	const { start } = useOverriddenStart(
		RoutinesKind,
		props.workspace,
		thing,
		fields,
		(data) => data.disabled,
		allOn,
	);
	return start === undefined ? null : <Draft {...props} start={start} />;
}

function Draft({
	blocked,
	onState,
	prefill,
	start,
}: Make & { start: readonly Tool[] }) {
	const [off, setOff] = useState(prefill?.disabled ?? start);
	useMakeState(
		onState,
		() => ({ kind: "ready", input: { disabled: [...off] } }),
		[off],
	);
	function change(tool: Tool, on: boolean) {
		setOff((current) =>
			on ? current.filter((name) => name !== tool) : [...current, tool],
		);
	}
	return (
		<div data-switches-make>
			<Rows
				off={off}
				mode={{ kind: "draft", change: blocked ? undefined : change }}
			/>
		</div>
	);
}

export function RoutinesSettings({
	held,
	readOnly,
}: Pick<Settings, "held" | "readOnly">) {
	const off = useWatch(held.can.read?.disabled);
	if (off === undefined) return null;
	return (
		<Stack data-switches-settings gap="xxSmall">
			<Rows off={off} mode={{ kind: "live", held, readOnly }} />
		</Stack>
	);
}

type RowsProps = {
	off: readonly Tool[];
	mode:
		| { kind: "draft"; change: ((tool: Tool, on: boolean) => void) | undefined }
		| ({ kind: "live" } & Pick<Settings, "held" | "readOnly">);
};

function Rows(props: RowsProps) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowNote>{t("toolsNote")}</RowNote>
			<RowList data={{ "data-switches": "" }}>
				{tools.map((tool) => (
					<ToolRow key={tool} tool={tool} {...props} />
				))}
			</RowList>
		</>
	);
}

function ToolRow({ tool, off, mode }: RowsProps & { tool: Tool }) {
	const { t } = useMessages(messages);
	const action = useAction(mode.kind === "live" ? mode.held : undefined);
	const Row = mode.kind === "draft" ? CheckRow : SwitchRow;
	let onChange: ((on: boolean) => void) | undefined;
	if (mode.kind === "draft") {
		const { change } = mode;
		if (change) onChange = (on) => change(tool, on);
	} else {
		const edit = mode.readOnly ? undefined : mode.held.can.edit;
		if (edit)
			onChange = (on) =>
				void action.run((ctx) => edit.switchTool({ tool, on }, ctx));
	}
	return (
		<>
			{tool === MANAGE ? (
				<ManageRow
					row={Row}
					off={off}
					onSwitch={action.pending ? undefined : onChange}
				/>
			) : (
				<Row
					checked={!off.includes(tool)}
					disabled={action.pending}
					data={{ "data-switch": tool }}
					label={t(tool)}
					{...(onChange ? { onChange } : {})}
				/>
			)}
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
