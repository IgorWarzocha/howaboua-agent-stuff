import {
	CheckRow,
	type MakeProps,
	RowList,
	useMakeState,
	useMessages,
	useOverriddenStart,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	FIRST_SWITCHES,
	type McpFilesId,
	McpFilesKind,
	type McpFilesSwitches,
} from "../files-kind.ts";
import { messages } from "../messages.ts";

export const SWITCH_NAMES = ["machineFile", "projectFile"] as const;
export const PATHS = {
	machineFile: "~/.config/pi/mcp.json",
	projectFile: ".pi/mcp.json",
};

type Props = MakeProps<Partial<McpFilesSwitches>>;

/** Starts from the switches it takes over from. */
export function FilesMake({ overrides, ...props }: Props) {
	return overrides === undefined ? (
		<Form {...props} start={FIRST_SWITCHES} />
	) : (
		<From {...props} thing={overrides as McpFilesId} />
	);
}

function From({ thing, ...props }: Props & { readonly thing: McpFilesId }) {
	const { start } = useOverriddenStart(
		McpFilesKind,
		props.workspace,
		thing,
		SWITCH_NAMES,
		({ machineFile, projectFile }) => ({ machineFile, projectFile }),
		FIRST_SWITCHES,
	);
	return start === undefined ? null : <Form {...props} start={start} />;
}

function Form({
	onState,
	prefill,
	start,
}: Props & { readonly start: McpFilesSwitches }) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState(() => ({ ...start, ...prefill }));
	useMakeState(onState, () => ({ kind: "ready", input: shown }), [shown]);
	return (
		<RowList>
			{SWITCH_NAMES.map((name) => (
				<CheckRow
					checked={shown[name]}
					description={PATHS[name]}
					key={name}
					label={t(name)}
					onChange={(on) => setShown({ ...shown, [name]: on })}
				/>
			))}
		</RowList>
	);
}
