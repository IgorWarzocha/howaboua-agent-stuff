import { Stack } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import type { MANAGE } from "@earendil-works/pi-roam/v1/harness";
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
import { useState } from "react";
import { CardsKind, SWITCHES } from "../contract.ts";
import { messages } from "../messages.ts";

type Switch = (typeof SWITCHES)[number];
type StoredSwitch = Switch | typeof MANAGE;
type Make = MakeProps<{ readonly disabled: StoredSwitch[] }>;
type Settings = ThingSettingsProps<typeof CardsKind>;

const ALL_ON: readonly StoredSwitch[] = [];
const FIELDS = ["disabled"] as const;

const visibleSwitches = (disabled: readonly StoredSwitch[]): Switch[] =>
	SWITCHES.filter((tool) => disabled.includes(tool));

export function CardsMake({ overrides, ...props }: Make) {
	return overrides === undefined ? (
		<Draft {...props} start={ALL_ON} />
	) : (
		<Override {...props} thing={overrides} />
	);
}

function Override({ thing, ...props }: Make & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		CardsKind,
		props.workspace,
		thing,
		FIELDS,
		(data) => data.disabled,
		ALL_ON,
	);
	return start === undefined ? null : <Draft {...props} start={start} />;
}

function Draft({
	blocked,
	onState,
	prefill,
	start,
}: Make & { readonly start: readonly StoredSwitch[] }) {
	const [off, setOff] = useState<readonly Switch[]>(() =>
		visibleSwitches(prefill?.disabled ?? start),
	);
	useMakeState(
		onState,
		() => ({ kind: "ready", input: { disabled: [...off] } }),
		[off],
	);
	function change(tool: Switch, on: boolean) {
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

export function CardsSettings({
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
	readonly off: readonly StoredSwitch[];
	readonly mode:
		| {
				readonly kind: "draft";
				readonly change: ((tool: Switch, on: boolean) => void) | undefined;
		  }
		| ({ readonly kind: "live" } & Pick<Settings, "held" | "readOnly">);
};

function Rows(props: RowsProps) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			<RowList data={{ "data-switches": "" }}>
				{SWITCHES.map((tool) => (
					<ToolRow key={tool} tool={tool} {...props} />
				))}
			</RowList>
		</>
	);
}

function ToolRow({ tool, off, mode }: RowsProps & { readonly tool: Switch }) {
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
			<Row
				checked={!off.includes(tool)}
				disabled={action.pending}
				data={{ "data-switch": tool }}
				label={t(tool)}
				{...(onChange ? { onChange } : {})}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
